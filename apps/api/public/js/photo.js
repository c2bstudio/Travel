// A place's photograph and its credit, fetched only once the picture is about to be seen.
import { api, h } from "./core.js";

const answers = new Map();
const waiting = new WeakMap();
const watcher = new IntersectionObserver((entries) => {
  for (const e of entries) {
    if (!e.isIntersecting) continue;
    watcher.unobserve(e.target);
    waiting.get(e.target)?.();
  }
}, { rootMargin: "300px" }); // start a little before the card scrolls into view

/** [picture, credit]. The credit is a link, so it is returned apart and never ends up inside a button. */
/** `known` is the photo when the list already sent it (null: there is none); left out, it is fetched. */
export function photo(id, name, classes, known) {
  const box = h("span relative block overflow-hidden bg-base-200 rounded-field shrink-0", { class: classes });
  const credit = h("small block truncate text-[10px] opacity-60");
  const none = () => box.replaceChildren(h("span absolute inset-0 flex items-center justify-center text-center text-[11px] opacity-60 p-1", {}, "No photo yet"));
  const draw = (p) => {
    if (!p) return none();
    box.replaceChildren(
      h("img absolute inset-0 h-full w-full object-cover", { loading: "lazy", decoding: "async", src: p.src, alt: p.nearby ? `Photo taken near ${name}` : name, onerror: none }),
      p.nearby ? h("span absolute left-1 bottom-1 rounded-selector bg-black/70 text-white text-[10px] px-1", {}, "Nearby") : "");
    credit.replaceChildren(h("a link", { href: p.page, target: "_blank", rel: "noopener noreferrer", title: `${p.credit}, ${p.license}` }, `Photo: ${p.credit}, ${p.license}`));
  };
  if (known !== undefined) {
    draw(known);
    return [box, credit];
  }
  box.classList.add("skeleton");
  waiting.set(box, async () => {
    if (!answers.has(id)) answers.set(id, api(`/places/${id}/photo`));
    let answer;
    try {
      answer = await answers.get(id);
    } catch {
      answer = { unavailable: true };
    }
    if (answer.unavailable) answers.delete(id);
    box.classList.remove("skeleton");
    draw(answer.photo);
  });
  watcher.observe(box);
  return [box, credit];
}
