import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { setImmediate as settle } from "node:timers/promises";
import { onGallery } from "../../src/scripts/photo-lightbox.ts";

test("gallery ignores stale clicks and cleans up between Astro navigations", async (t) => {
  // Exercise the real click and navigation handlers without a browser or network.
  class Element extends EventTarget {
    hidden = false;
    isConnected = true;
    closest() { return this; }
    focus(options) { this.focusOptions = options; }
  }
  const grid = new Element();
  const marker = new Element();
  const links = ["/a", "/b"].map((href) => Object.assign(new Element(), { href }));
  grid.querySelectorAll = () => links;
  grid.contains = (target) => links.includes(target);
  const history = [];
  const opened = [];
  globalThis.Element = Element;
  globalThis.document = Object.assign(new EventTarget(), { querySelector: () => grid });
  globalThis.location = { assign: (url) => history.push(url) };
  globalThis.mockViewer = (_gallery, items, index) => {
    const listeners = {};
    return {
      opener: {},
      on(type, callback) { listeners[type] = callback; },
      init() { opened.push({ link: items[index], close: listeners.destroy }); },
    };
  };
  const hooks = registerHooks({
    resolve(id, context, next) {
      if (id !== "./photo-viewer") return next(id, context);
      return { url: "data:text/javascript,export const createViewer=(...args)=>globalThis.mockViewer(...args)", shortCircuit: true };
    },
  });
  t.after(() => {
    hooks.deregister();
    for (const key of ["Element", "document", "location", "mockViewer"]) delete globalThis[key];
  });
  const click = (target, options) => {
    const event = Object.assign(new Event("click", { cancelable: true }), options);
    Object.defineProperty(event, "target", { value: target });
    grid.dispatchEvent(event);
    return event.defaultPrevented;
  };
  const mounts = [];
  onGallery("#photo-grid", (page) => mounts.push(page));
  document.dispatchEvent(new Event("astro:page-load"));
  assert.equal(mounts.length, 1);
  assert.equal(click(links[0], { ctrlKey: true }), false);
  assert.equal(click(links[0], { button: 1 }), false);
  assert.equal(click(links[0]), true);
  click(links[1]);
  await settle();
  assert.deepEqual(opened.map(({ link }) => link), [links[1]]);
  opened[0].close();
  assert.deepEqual(links[1].focusOptions, { preventScroll: true });

  click(links[0]);
  grid.hidden = true;
  await settle();
  assert.equal(opened.length, 1);
  mounts[0].openGroup([links[1]], marker);
  await settle();
  assert.equal(opened[1].link, links[1]);
  opened[1].close();
  assert.deepEqual(marker.focusOptions, { preventScroll: true });

  grid.hidden = false;
  click(links[0]);
  document.dispatchEvent(new Event("astro:before-swap"));
  await settle();
  assert.equal(opened.length, 2);
  assert.equal(click(links[0]), false);
  document.dispatchEvent(new Event("astro:page-load"));
  assert.equal(mounts.length, 2);
  globalThis.mockViewer = () => { throw new Error("viewer unavailable"); };
  click(links[0]);
  click(links[1]);
  await settle();
  assert.deepEqual(history, ["/b"]);
});
