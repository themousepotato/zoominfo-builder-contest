/** Fills {name} placeholders. Unknown placeholders are left as they are. */
export function fill(template: string, values: Record<string, string | number>): string {
	return template.replace(/\{(\w+)\}/g, (match, key: string) => (key in values ? String(values[key]) : match));
}

/** Cuts text to at most `max` characters, ending in `ellipsis` when cut, at a word break when one is near. */
export function shorten(text: string, max: number, ellipsis: string): string {
	const clean = text.replace(/\s+/g, " ").trim();
	if (clean.length <= max) return clean;
	const cut = clean.slice(0, max - ellipsis.length);
	const space = cut.lastIndexOf(" ");
	return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()}${ellipsis}`;
}

/** Joins items as "a", "a and b" or "a, b and c". The joining word comes from the caller. */
export function listJoin(items: string[], and: string): string {
	if (items.length <= 1) return items.join("");
	return `${items.slice(0, -1).join(", ")} ${and} ${items[items.length - 1]}`;
}
