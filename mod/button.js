// The "Review" button beside Files and Changes in the tab row: a block of its
// own in a personal layout (props.button), as the shipped tab row can't take
// buttons from mods. Opens the Start review dialog.
import { h_flex } from "gpui-base";
import { svg } from "gpui-kit";
import { run, theme } from "herdr";

export default class ReviewButton {
  render() {
    const t = theme();
    // Same height and look as the tab row's panel buttons; the block's own drag area stays draggable.
    return h_flex().size_full().items_end()
      .child(h_flex().h(35).items_center()
        .child(h_flex().id("review-open").h(28).px(9).gap(6).flex_none().items_center().rounded(7)
          .text_size(12.5).text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground))
          .accessibility_label("Start review")
          .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
          .on_click(() => run("mod.open", { name: "review" }))
          .child(svg("mods/review/review.svg").size(14)).child("Review")));
  }
}
