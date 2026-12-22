// What's new: WHATS-NEW.md from the repo's main branch, so every copy of the app shows the latest list without a new release.
// The dev server shows this copy's own file instead, so a new section can be checked before it's pushed.
const WHATS_NEW_URL = import.meta.env.DEV ? `${import.meta.env.BASE_URL}WHATS-NEW.md`
  : 'https://raw.githubusercontent.com/HuskerTheCat/FTC_Ultimate_Inventory/main/WHATS-NEW.md';
// The top section this device last opened, so ☰ shows a dot only when it changes.
const SEEN_KEY = 'ftc-inventory-whats-new-seen';

// The file from its first version heading on; the title and note above it are for whoever edits the file.
async function fetchSections() {
  const response = await fetch(WHATS_NEW_URL, { cache: 'no-store' });
  if (!response.ok) throw new Error(`Couldn’t load What’s new (${response.status}).`);
  const text = await response.text();
  const start = text.indexOf('\n## ');
  if (start < 0) throw new Error('WHATS-NEW.md has no ## sections.');
  return text.slice(start + 1);
}

const splitSections = (sections) => sections.split(/\n(?=## )/);
const topSection = (sections) => splitSections(sections)[0].trim();
// A version is a patch when its heading ends in "· Patch", otherwise an update.
const PATCH = /^(## .*?)\s*· *patch\s*$/im;

export async function hasUnseenNews() {
  return topSection(await fetchSections()) !== localStorage.getItem(SEEN_KEY);
}

// The sections as HTML, each marked as an update or a patch, links opening outside the app. Opening them counts as seen.
export async function whatsNewHtml() {
  const [sections, { marked }] = await Promise.all([fetchSections(), import('marked')]);
  localStorage.setItem(SEEN_KEY, topSection(sections));
  return splitSections(sections).map((section) => {
    const kind = PATCH.test(section) ? 'Patch' : 'Update';
    const html = marked.parse(section.replace(PATCH, '$1')).replace('</h2>', ` <span class="kind">${kind}</span></h2>`);
    return `<section class="${kind.toLowerCase()}">${html}</section>`;
  }).join('').replaceAll('<a href=', '<a target="_blank" rel="noopener" href=');
}
