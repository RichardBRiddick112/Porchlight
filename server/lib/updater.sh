# Updates Porchlight itself. The helper starts this in a container of its own (lib/updater.js), because the app and the
# helper are both replaced on the way. Until the new version is built, nothing that's running changes, and if the new
# version doesn't start, the old one comes back. It never deletes a file: its own work goes with its container.
#
# Lines for the helper: "@step" is what it's doing, "!reason" why it stopped, "~kept" that someone's own
# docker-compose.yml couldn't be combined with the new one.
set -u
W=${WORK:-/work}
FILES='docker-compose.yml docker-compose.zigbee.yml'
stop() { echo "!$1"; [ -f "$W/log" ] && tail -n 15 "$W/log"; exit 1; }
plain() { tr -d '\r' < "$1"; }
same() { cmp -s "$1" "$2"; }
args=''
for f in $STARTED; do args="$args -f $f"; done # the files Docker was started with, such as the one for a Zigbee stick
up() { docker compose -p "$PROJECT" $args up -d --wait --wait-timeout 180 >> "$W/log" 2>&1; }
back() {
  docker tag porchlight:previous porchlight:latest && docker tag porchlight-addons:previous porchlight-addons:latest
  docker rmi porchlight:previous porchlight-addons:previous
} > /dev/null 2>&1
keep() { cp "$W/new/$1" "$W/new/${1%.yml}.new.yml"; cp "$1" "$W/new/$1"; kept=1; }

mkdir -p "$W/new" "$W/base" "$W/yml" && : > "$W/log" || stop save
cd "$FOLDER" || stop folder
[ -f docker-compose.yml ] || stop folder
[ -e .git ] && stop git
for f in $STARTED; do [ -f "$f" ] || stop folder; done

echo @download
wget -qO "$W/new.tar.gz" "$SOURCE" 2>> "$W/log" || stop download
tar -xzf "$W/new.tar.gz" -C "$W/new" --strip-components=1 2>> "$W/log" || stop download
[ -f "$W/new/docker-compose.yml" ] && [ -f "$W/new/package.json" ] || stop download

echo @build
docker tag "$APP_IMAGE" porchlight:previous && docker tag "$HELPER_IMAGE" porchlight-addons:previous || stop build
docker compose -p "$PROJECT" -f "$W/new/docker-compose.yml" build >> "$W/log" 2>&1 || { back; stop build; }

# ---- The folder on the computer, so starting it by hand later starts this version too ----
echo @save
# The files as they came with the version that's running, to see what someone changed. Not the ones next to the app: that
# was built from this folder, so it has the changes too.
docker cp "$HELPER:/app/server/data/shipped/." "$W/base" >> "$W/log" 2>&1 || { back; stop save; }
kept=''
for f in $FILES; do
  [ -f "$f" ] && [ -f "$W/new/$f" ] || continue
  plain "$f" > "$W/yml/mine"; plain "$W/new/$f" > "$W/yml/new"
  same "$W/yml/mine" "$W/yml/new" && continue
  if [ -f "$W/base/$f" ]; then
    plain "$W/base/$f" > "$W/yml/base"
    same "$W/yml/mine" "$W/yml/base" && continue
    # Someone's own settings, such as another port, go into the new file.
    git merge-file -p "$W/yml/mine" "$W/yml/base" "$W/yml/new" > "$W/yml/both" 2>> "$W/log" && cp "$W/yml/both" "$W/new/$f" && continue
  fi
  keep "$f"
done
# Files of their own, such as docker-compose.override.yml, are only there to check that everything fits together.
for f in $STARTED; do [ -f "$W/new/$f" ] || cp "$f" "$W/new/$f"; done
own=''; [ -f .env ] && own="--env-file $W/env" && cp .env "$W/env"
if ! (cd "$W/new" && docker compose $own -p "$PROJECT" $args config -q) >> "$W/log" 2>&1; then
  for f in $FILES; do [ -f "$f" ] && [ -f "$W/new/$f" ] && ! same "$f" "$W/new/$f" && keep "$f"; done
fi

(cd "$W/new" && find . -type f) > "$W/files"
while IFS= read -r f; do [ -e "$f" ] && echo "$f"; done < "$W/files" > "$W/there"
tar -cf "$W/before.tar" -T "$W/there" 2>> "$W/log" || { back; stop save; }
restore() { tar -xf "$W/before.tar" -C "$FOLDER" >> "$W/log" 2>&1; }
# A brand or infrared file makes place for the new one. Someone may have changed it, so the old one is kept.
was=$(sed -n 's/^  "version": "\([0-9.]*\)".*/\1/p' package.json)
old="replaced/${was:-before}"
grep -E '^\./(integrations|ir-codes)/' "$W/there" > "$W/brands"
while IFS= read -r f; do
  same "$f" "$W/new/$f" && continue
  { mkdir -p "$old/$(dirname "$f")" && cp "$f" "$old/$f"; } 2>> "$W/log" || { back; stop save; }
done < "$W/brands"
owner=$(stat -c %u:%g docker-compose.yml)
cp -R "$W/new/." . 2>> "$W/log" || { restore; back; stop save; }
# Not possible on a Windows disk, and not needed there.
tr '\n' '\0' < "$W/files" | xargs -0 chown "$owner" 2> /dev/null
[ -d replaced ] && chown -R "$owner" replaced 2> /dev/null

echo @restart
if ! up; then
  docker logs --tail 5 porchlight >> "$W/log" 2>&1
  restore; back
  up && stop start
  stop stuck
fi
docker rmi porchlight:previous porchlight-addons:previous > /dev/null 2>&1
[ -n "$kept" ] && echo '~kept'
echo @done
