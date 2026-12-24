// Reads the comment at the top of an integration file: its version, and the notes people see in the app.
//
//   /*
//   My brand
//   Version 1.0.0
//
//   ## How to connect
//   1. Do this.
//   */

/** @returns {{ version: string, notes: string }} empty when the file has no such comment */
export function readNotes(source) {
  const comment = /^\uFEFF?(?:[ \t]*(?:\/\/.*)?\r?\n)*[ \t]*\/\*([\s\S]*?)\*\//.exec(source)?.[1] ?? '';
  const lines = comment.split(/\r?\n/).map((l) => l.replace(/^[ \t]*\* ?/, '').trimEnd());
  const at = lines.findIndex((l) => /^version:?\s+\S+$/i.test(l.trim()));
  if (at < 0) return { version: '', notes: lines.join('\n').trim() };
  // The lines above the version are the title, which the app already shows.
  return { version: lines[at].trim().split(/\s+/)[1].slice(0, 20), notes: lines.slice(at + 1).join('\n').trim() };
}

/** Splits notes into sections with paragraphs, lists and commands to copy. */
export function parseNotes(notes) {
  const sections = [{ title: '', blocks: [] }];
  for (const line of notes.split('\n')) {
    const { blocks } = sections.at(-1);
    const block = blocks.at(-1);
    let m;
    if ((m = /^##\s+(.+)$/.exec(line))) sections.push({ title: m[1], blocks: [] });
    else if (!line.trim()) { if (block) block.ended = true; } else if ((m = /^(?: {4,}|\t)(.+)$/.exec(line))) {
      // An indented line is a command. Under a step, it belongs to that step.
      if (block?.items) block.items.at(-1).code.push(m[1]); else blocks.push({ code: [m[1]] });
    } else if ((m = /^\s*(\d+[.)]|[-*])\s+(.+)$/.exec(line))) {
      const steps = /\d/.test(m[1]);
      const list = block?.items && block.steps === steps ? block : { steps, items: [] };
      if (list !== block) blocks.push(list);
      list.ended = false;
      list.items.push({ text: m[2], code: [] });
    } else if (block?.items && !block.ended) block.items.at(-1).text += ` ${line.trim()}`;
    else if (block?.text && !block.ended) block.text += ` ${line.trim()}`;
    else blocks.push({ text: line.trim() });
  }
  return sections.filter((s) => s.title || s.blocks.length);
}
