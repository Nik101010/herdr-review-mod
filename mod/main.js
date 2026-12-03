// Review: opened from the palette it is the "Start review" dialog; inside a
// review tab (props.review) it is the review pane.
import { View } from "gpui-kit";
import { props } from "herdr";
import StartDialog from "./start.js";
import ReviewPane from "./pane.js";

export default class Review extends View {
  init(_props, cx) {
    const p = props() ?? {};
    this.part = p.review ? new ReviewPane(p, cx) : new StartDialog(cx);
  }

  render(cx) {
    return this.part.render(cx);
  }

  async close() {
    this.part.close?.();
  }
}
