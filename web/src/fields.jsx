// What a brand asks for, such as an address or a password. Used when adding a device and when changing its configuration.
import { useState } from 'preact/hooks';
import { ExternalLink } from 'lucide-preact';
import { Field } from './ui.jsx';

/** What to do next, such as a button to press on the device or a page of the brand to open. */
export const StepNote = ({ step }) => <div class="pairing"><strong>{step.title}</strong><p>{step.text}</p>
  {step.picture?.startsWith('data:image/') && <img src={step.picture} alt="The picture with letters" />}
  {step.link?.url.startsWith('https://') && <a class="btn btn-plain" href={step.link.url} target="_blank" rel="noreferrer"><ExternalLink size={20} aria-hidden="true" />{step.link.name}</a>}</div>;

/** Several files at once, such as the keys that come out of pairing. Only their text is sent on. */
function FilesField({ field, value, onChange }) {
  const [names, setNames] = useState([]);
  const pick = async (e) => {
    const files = [...e.currentTarget.files].slice(0, 10);
    setNames(files.map((f) => f.name));
    onChange(files.some((f) => f.size > 100_000) ? [] : await Promise.all(files.map((f) => f.text())));
  };
  return <Field label={field.label} help={field.help}>{(id) => <><input id={id} class="files-input" type="file" multiple required={field.required && !value?.length} onChange={pick} />
    {names.length > 1 && <p class="muted">{names.join(', ')}</p>}</>}</Field>;
}

const ADDRESS_HELP = 'Looks like 192.168.1.20. You can find it in the brand’s own app, or in your router’s list of devices.';

export function DeviceFields({ fields, values, onChange }) {
  // A field can depend on what was chosen in another one, such as the address of "Another service".
  const chosen = (key) => values[key] ?? fields.find((f) => f.key === key)?.value ?? '';
  return fields.filter((f) => Object.entries(f.when ?? {}).every(([key, v]) => chosen(key) === v)).map((f) => {
    const set = (v) => onChange((old) => ({ ...old, [f.key]: v }));
    const field = f.saved ? { ...f, label: f.type === 'files' ? `New files: ${f.label.toLowerCase()}` : f.label, help: f.type === 'files' ? `Only if you paired again. Leave this empty to keep the saved ones. ${f.help ?? ''}` : 'Saved, but not shown. Leave this empty to keep it.' } : f;
    if (f.type === 'files') return <FilesField key={f.key} field={field} value={values[f.key]} onChange={set} />;
    if (f.type === 'choice') return <Field key={f.key} label={f.label} help={f.help}>{(id) => <select id={id} required={f.required} value={values[f.key] ?? f.value ?? ''} onChange={(e) => set(e.currentTarget.value)}>{f.options.map((o) => <option key={o.value} value={o.value}>{o.name}</option>)}</select>}</Field>;
    const plainAddress = f.type === 'address' && !f.help;
    return <Field key={f.key} label={f.label + (f.required || plainAddress || f.saved ? '' : ' (optional)')} help={plainAddress ? ADDRESS_HELP : field.help}
      type={f.type === 'password' ? 'password' : f.type === 'email' ? 'email' : 'text'} inputMode={f.type === 'address' ? 'decimal' : f.type === 'code' ? 'numeric' : undefined} autoComplete={f.type === 'code' ? 'one-time-code' : f.type === 'password' ? 'new-password' : 'off'}
      placeholder={f.saved ? '••••••••' : f.placeholder} required={f.required} value={values[f.key] ?? ''} onInput={(e) => set(e.currentTarget.value)} />;
  });
}
