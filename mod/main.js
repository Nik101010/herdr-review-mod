// Review: opened from the palette it is the "Start review" dialog; inside a
// review tab (props.review) it is the review pane; props.button is the tab
// row's Review button (button.js). props.open names a review
// file to restore (target.js; from the `open` script or a clicked link).
import { View, div } from "gpui-kit";
import { props, theme } from "herdr";
import StartDialog from "./start.js";
import ReviewPane from "./pane.js";
import ReviewButton from "./button.js";
import { parseTarget } from "./target.js";
import { restoreReview } from "./notes.js";

export default class Review extends View {
  init(_props, cx) {
    const p = props() ?? {};
    if (p.button) this.part = new ReviewButton();
    else if (p.review) this.part = new ReviewPane(p, cx);
    else if (p.open) this.restore(p, cx);
    else this.part = new StartDialog(cx);
  }

  // The repos from the file's header, then the pane, starting where the target says.
  restore(p, cx) {
    this.part = null;
    this.error = "";
    cx.spawn(async (cx) => {
      const { file, entry } = parseTarget(p.open);
      try {
        const review = await restoreReview(file, p.machine ?? null);
        this.part = new ReviewPane({ review, tab: p.tab, terminal: p.terminal, opened: p.opened, entry, replaces: true }, cx);
      } catch (e) { this.error = String(e.message ?? e); }
      cx.notify();
    });
  }

  render(cx) {
    if (this.part) return this.part.render(cx);
    const t = theme();
    return div().size_full().p(16).bg(t.background).text_size(13)
      .text_color(this.error ? t.blocked : t.muted)
      .child(this.error ? `Couldn't open the review: ${this.error}` : "Opening the review…");
  }

  async close() {
    this.part?.close?.();
  }
}
