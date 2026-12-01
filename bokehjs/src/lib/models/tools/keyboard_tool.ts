import {Tool, ToolView} from "./tool"
import {OnOffButton} from "./on_off_button"
import {update_ranges} from "./gestures/pan_tool"
import {collect_scales} from "./actions/zoom_base_tool"
import type {XYPlotView} from "../plots/xy_plot_canvas"
import type {RangeInfo, RangeState} from "../plots/range_manager"
import type {StateType} from "../plots/state_manager"
import type {Scale} from "../scales/scale"
import {Dimensions} from "core/enums"
import type * as p from "core/properties"
import type {KeyEvent} from "core/ui_events"
import {scale_range} from "core/util/zoom"
import * as canvas_css from "styles/canvas.css"
import {tool_icon_keyboard} from "styles/icons.css"

/**
 * JupyterLab (Lumino) handles keyboard shortcuts in the capture phase, so they can't
 * be stopped from a plot. However, it ignores key events from elements marked with
 * this attribute.
 */
const SUPPRESS_SHORTCUTS = "data-lm-suppress-shortcuts"

/** The element that `event.target` refers to outside of any shadow roots. */
function outermost_host(el: Element): Element {
  let host = el
  for (let root = host.getRootNode(); root instanceof ShadowRoot; root = host.getRootNode()) {
    host = root.host
  }
  return host
}

function deep_active_element(): Element | null {
  let el = document.activeElement
  while (el?.shadowRoot?.activeElement != null) {
    el = el.shadowRoot.activeElement
  }
  return el
}

function deep_contains(ancestor: Node, node: Node): boolean {
  let current: Node | null = node
  while (current != null) {
    if (ancestor.contains(current)) {
      return true
    }
    const root: Node = current.getRootNode()
    current = root instanceof ShadowRoot ? root.host : null
  }
  return false
}

type XY = {x: number, y: number}

/** All keyboard tools on the page, to know if any of their plots has focus. */
const keyboard_views: Set<KeyboardToolView> = new Set()

/** Ask to click on a plot, if the keyboard is turned on, but no plot would receive keys. */
function update_hints(): void {
  const views = [...keyboard_views]
  const has_target = views.some((view) => view.is_target)
  for (const view of views) {
    view.toggle_hint(view.model.active && !has_target)
  }
}

/**
 * Listens only to key events of plot's own event layer, i.e. only when the plot has
 * focus. Never listens to the document and never reports keys to the document's model.
 */
export class KeyboardToolView extends ToolView {
  declare model: KeyboardTool
  declare readonly parent: XYPlotView

  get plot_view(): XYPlotView {
    return this.parent
  }

  protected get events_el(): HTMLElement {
    return this.plot_view.canvas.events_el
  }

  protected _has_focus: boolean = false
  /** Whether keys currently go to this tool's plot. */
  get is_target(): boolean {
    return this.model.active && this._has_focus
  }

  toggle_hint(show: boolean): void {
    this.events_el.classList.toggle(canvas_css.keyboard_hint, show)
  }

  protected _suppressed_el: Element | null = null
  protected _uncommitted: StateType | null = null

  override connect_signals(): void {
    super.connect_signals()

    keyboard_views.add(this)

    const {ui_event_bus} = this.plot_view.canvas
    this.connect(ui_event_bus.focus, () => {
      this._has_focus = true
      this._update_state()
    })
    this.connect(ui_event_bus.blur, () => {
      this._has_focus = false
      this._commit()
      this._update_state()
    })

    this._update_state()
  }

  override remove(): void {
    this._release_shortcuts()
    keyboard_views.delete(this)
    this.events_el.classList.remove(canvas_css.keyboard)
    this.toggle_hint(false)
    update_hints()
    super.remove()
  }

  override activate(): void {
    this._update_state()

    // Move focus from the toolbar to the plot, so that the keys work immediately. Don't
    // steal focus from elsewhere, e.g. if activated programmatically or by a toolbar
    // shared between plots, in which case the user has to choose (focus) a plot.
    const active_el = deep_active_element()
    if (active_el != null && active_el != this.events_el && deep_contains(this.plot_view.el, active_el)) {
      this.events_el.focus({preventScroll: true})
    }
  }

  override deactivate(): void {
    this._commit()
    this._update_state()
  }

  protected _update_state(): void {
    this.events_el.classList.toggle(canvas_css.keyboard, this.model.active)
    update_hints()

    if (this.is_target) {
      this._suppress_shortcuts()
    } else {
      this._release_shortcuts()
    }
  }

  protected _suppress_shortcuts(): void {
    const host = outermost_host(this.events_el)
    if (this._suppressed_el == null && !host.hasAttribute(SUPPRESS_SHORTCUTS)) {
      host.setAttribute(SUPPRESS_SHORTCUTS, "true")
      this._suppressed_el = host
    }
  }

  protected _release_shortcuts(): void {
    this._suppressed_el?.removeAttribute(SUPPRESS_SHORTCUTS)
    this._suppressed_el = null
  }

  override _keydown(ev: KeyEvent): boolean {
    const {native} = ev
    if (!this.model.active || native.defaultPrevented || native.isComposing) {
      return false
    }

    // Ignore keys that bubbled from UI elements embedded in the plot, e.g. text inputs.
    if (native.composedPath()[0] != this.events_el) {
      return false
    }

    // Leave browser, OS and application shortcuts alone.
    if (native.ctrlKey || native.altKey || native.metaKey) {
      return false
    }

    if (!this._handle_key(native.key, native.shiftKey)) {
      return false
    }

    native.preventDefault()
    native.stopPropagation()
    return true
  }

  override _keyup(_ev: KeyEvent): boolean {
    this._commit()
    return false
  }

  protected _handle_key(key: string, shift: boolean): boolean {
    const {dimensions, pan_factor, page_factor, zoom_factor} = this.model

    // Shift is required to type these on some keyboard layouts.
    switch (key) {
      case "+":
      case "=": return this._zoom_by(zoom_factor)
      case "-":
      case "_": return this._zoom_by(-zoom_factor/(1 - zoom_factor))
      default:
    }

    switch (key) {
      case "PageUp":
      case "PageDown": {
        const sign = key == "PageUp" ? -1 : 1
        const horizontal = dimensions == "width" || shift
        return this._pan_by(horizontal ? {x: sign*page_factor, y: 0} : {x: 0, y: sign*page_factor})
      }
      default:
    }

    if (shift) {
      return false
    }

    switch (key) {
      case "ArrowLeft":  return this._pan_by({x: -pan_factor, y: 0})
      case "ArrowRight": return this._pan_by({x: +pan_factor, y: 0})
      case "ArrowUp":    return this._pan_by({x: 0, y: -pan_factor})
      case "ArrowDown":  return this._pan_by({x: 0, y: +pan_factor})
      case "Home": {
        this._uncommitted = null
        this.plot_view.reset()
        return true
      }
      default: return false
    }
  }

  /** Move the viewport by a fraction of frame's size, where positive is right and down. */
  protected _pan_by({x, y}: XY): boolean {
    const {dimensions} = this.model
    if ((x != 0 && dimensions == "height") || (y != 0 && dimensions == "width")) {
      return false
    }

    const {frame} = this.plot_view
    const {bbox} = frame
    const sdx = x*bbox.width
    const sdy = y*bbox.height
    const {x0, x1, y0, y1} = bbox.translate(sdx, sdy)

    // Update only the dimension in play, to not turn off auto-ranging in the other one.
    const xrs = x != 0 ? update_ranges(frame.x_scales, x0, x1) : new Map()
    const yrs = y != 0 ? update_ranges(frame.y_scales, y0, y1) : new Map()

    const pan_info = {xrs, yrs, sdx, sdy}
    this.plot_view.update_range(pan_info, {panning: true})
    this._updated("pan")
    return true
  }

  protected _zoom_by(factor: number): boolean {
    const {dimensions} = this.model
    const x_axis = dimensions != "height"
    const y_axis = dimensions != "width"

    const {x_target, y_target} = this.plot_view.frame
    const {x_scales, y_scales} = collect_scales(this.plot_view, "auto", 0)

    const zoom_info = scale_range(x_scales, y_scales, x_target, y_target, factor, x_axis, y_axis)
    this.plot_view.update_range(zoom_info, {scrolling: true, maintain_focus: true})
    this._updated(factor > 0 ? "zoom_in" : "zoom_out")
    return true
  }

  protected _updated(type: StateType): void {
    this._uncommitted = type
    this.model.document?.interactive_start(this.plot_view.model, () => this.plot_view.trigger_ranges_update_event())
  }

  /** Add an entry to the undo history. Holding down a key results in just one entry. */
  protected _commit(): void {
    const type = this._uncommitted
    if (type != null) {
      this._uncommitted = null
      this.plot_view.state.push(type, {range: this._current_ranges()})
    }
  }

  protected _current_ranges(): RangeInfo {
    const collect = (scales: Scale[]): RangeState => {
      return new Map(scales.map(({source_range: range}) => [range, {start: range.start, end: range.end}]))
    }
    const {x_scales, y_scales} = collect_scales(this.plot_view, "auto", 0)
    return {xrs: collect(x_scales), yrs: collect(y_scales)}
  }
}

export namespace KeyboardTool {
  export type Attrs = p.AttrsOf<Props>

  export type Props = Tool.Props & {
    dimensions: p.Property<Dimensions>
    zoom_factor: p.Property<number>
    pan_factor: p.Property<number>
    page_factor: p.Property<number>
  }
}

export interface KeyboardTool extends KeyboardTool.Attrs {}

export class KeyboardTool extends Tool {
  declare properties: KeyboardTool.Props
  declare __view_type__: KeyboardToolView

  static {
    this.prototype.default_view = KeyboardToolView

    this.define<KeyboardTool.Props>(({Percent}) => ({
      dimensions:  [ Dimensions, "both" ],
      zoom_factor: [ Percent, 0.1 ],
      pan_factor:  [ Percent, 0.1 ],
      page_factor: [ Percent, 1.0 ],
    }))
  }

  override tool_name = "Keyboard Navigation"
  override tool_icon = tool_icon_keyboard

  override get tooltip(): string {
    return this.description ?? `${this.computed_name} (+/-: zoom, arrows: pan, Page Up/Down: page, Home: reset)`
  }

  override tool_button(): OnOffButton {
    return OnOffButton.create({tool: this})
  }
}
