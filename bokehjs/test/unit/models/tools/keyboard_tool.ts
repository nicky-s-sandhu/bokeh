import {expect} from "#framework/assertions"
import {display} from "#framework/layouts"

import type {Dimensions} from "@bokehjs/core/enums"
import {Range1d} from "@bokehjs/models/ranges/range1d"
import {XYPlot} from "@bokehjs/models/plots/xy_plot"
import type {XYPlotView} from "@bokehjs/models/plots/xy_plot_canvas"
import {Tool} from "@bokehjs/models/tools/tool"
import {KeyboardTool} from "@bokehjs/models/tools/keyboard_tool"

const {round} = Math

const SUPPRESS = "data-lm-suppress-shortcuts"

describe("KeyboardTool", () => {
  async function mkplot(options: {active?: boolean, dimensions?: Dimensions} = {}) {
    const {active = true, dimensions = "both"} = options
    const tool = KeyboardTool.create({dimensions})
    const plot = XYPlot.create({
      x_range: Range1d.create({start: 0, end: 10}),
      y_range: Range1d.create({start: 0, end: 10}),
    })
    plot.add_tools(tool)
    const {view} = await display(plot)
    tool.active = active
    return {tool, view, el: view.canvas.events_el}
  }

  function press(el: Element, key: string, options: KeyboardEventInit = {}): KeyboardEvent {
    const event = new KeyboardEvent("keydown", {key, bubbles: true, composed: true, cancelable: true, ...options})
    el.dispatchEvent(event)
    return event
  }

  function release(el: Element, key: string): void {
    el.dispatchEvent(new KeyboardEvent("keyup", {key, bubbles: true, composed: true}))
  }

  function ranges({frame: {x_range, y_range}}: XYPlotView): number[] {
    return [x_range.start, x_range.end, y_range.start, y_range.end].map((v) => round(v*1e6)/1e6)
  }

  const initial = [0, 10, 0, 10]

  it("should be available under 'keyboard' alias, be off by default and not be an inspector", async () => {
    const tool = Tool.from_string("keyboard")
    expect(tool).to.be.instanceof(KeyboardTool)
    expect(tool.active).to.be.false

    const {view} = await mkplot({active: false})
    expect(view.model.toolbar.inspectors).to.be.equal([])
    expect(view.model.toolbar.auxiliaries.length).to.be.equal(1)
  })

  it("should support zooming in and out", async () => {
    for (const key of ["+", "="]) {
      const {view, el} = await mkplot()
      press(el, key)
      expect(ranges(view)).to.be.equal([0.5, 9.5, 0.5, 9.5])
      press(el, "-")
      expect(ranges(view)).to.be.equal(initial)
    }
  })

  it("should support panning", async () => {
    const {view, el} = await mkplot()
    press(el, "ArrowRight")
    expect(ranges(view)).to.be.equal([1, 11, 0, 10])
    press(el, "ArrowUp")
    expect(ranges(view)).to.be.equal([1, 11, 1, 11])
    press(el, "ArrowLeft")
    press(el, "ArrowDown")
    expect(ranges(view)).to.be.equal(initial)
  })

  it("should support paging", async () => {
    const {view, el} = await mkplot()
    press(el, "PageUp")
    expect(ranges(view)).to.be.equal([0, 10, 10, 20])
    press(el, "PageDown")
    expect(ranges(view)).to.be.equal(initial)
    press(el, "PageDown", {shiftKey: true})
    expect(ranges(view)).to.be.equal([10, 20, 0, 10])
  })

  it("should respect dimensions", async () => {
    const {view, el} = await mkplot({dimensions: "width"})
    expect(press(el, "ArrowUp").defaultPrevented).to.be.false
    expect(ranges(view)).to.be.equal(initial)
    press(el, "PageDown")
    expect(ranges(view)).to.be.equal([10, 20, 0, 10])
    press(el, "+")
    expect(ranges(view)).to.be.equal([10.5, 19.5, 0, 10])

    const {view: view_y, el: el_y} = await mkplot({dimensions: "height"})
    expect(press(el_y, "PageDown", {shiftKey: true}).defaultPrevented).to.be.false
    press(el_y, "+")
    expect(ranges(view_y)).to.be.equal([0, 10, 0.5, 9.5])
  })

  it("should support resetting", async () => {
    const {view, el} = await mkplot()
    press(el, "ArrowRight")
    press(el, "Home")
    expect(ranges(view)).to.be.equal(initial)
    release(el, "Home")
    expect(view.state.can_undo).to.be.false
  })

  it("should add one undo entry per key press and restore both dimensions", async () => {
    const {view, el} = await mkplot()
    press(el, "ArrowRight")
    press(el, "ArrowRight", {repeat: true})
    release(el, "ArrowRight")
    press(el, "ArrowUp")
    release(el, "ArrowUp")
    expect(ranges(view)).to.be.equal([2, 12, 1, 11])
    view.state.undo()
    expect(ranges(view)).to.be.equal([2, 12, 0, 10])
    view.state.undo()
    expect(ranges(view)).to.be.equal(initial)
    expect(view.state.can_undo).to.be.false
  })

  it("should consume only bound keys", async () => {
    const {view, el} = await mkplot()
    const seen: string[] = []
    const listener = (event: KeyboardEvent) => seen.push(event.key)
    document.addEventListener("keydown", listener)
    try {
      expect(press(el, "+").defaultPrevented).to.be.true
      const before = ranges(view)
      for (const key of ["a", "Tab", "Enter", "Escape", " "]) {
        expect(press(el, key).defaultPrevented).to.be.false
      }
      for (const mod of ["ctrlKey", "altKey", "metaKey"]) {
        expect(press(el, "-", {[mod]: true}).defaultPrevented).to.be.false
      }
      expect(press(el, "ArrowLeft", {shiftKey: true}).defaultPrevented).to.be.false
      expect(ranges(view)).to.be.equal(before)
    } finally {
      document.removeEventListener("keydown", listener)
    }
    expect(seen).to.be.equal(["a", "Tab", "Enter", "Escape", " ", "-", "-", "-", "ArrowLeft"])
  })

  it("should ignore all keys when turned off", async () => {
    const {tool, view, el} = await mkplot({active: false})
    expect(press(el, "+").defaultPrevented).to.be.false
    tool.active = true
    expect(press(el, "+").defaultPrevented).to.be.true
    tool.active = false
    const before = ranges(view)
    expect(press(el, "+").defaultPrevented).to.be.false
    expect(ranges(view)).to.be.equal(before)
  })

  it("should ignore keys outside the plot and in elements embedded in the plot", async () => {
    const {view, el} = await mkplot()
    const input = document.createElement("input")
    el.append(input)
    expect(press(input, "-").defaultPrevented).to.be.false
    expect(press(document.body, "-").defaultPrevented).to.be.false
    expect(ranges(view)).to.be.equal(initial)
  })

  it("should suppress JupyterLab shortcuts only when turned on and focused", async () => {
    const {tool, view, el} = await mkplot({active: false})
    const suppressed = () => document.querySelector(`[${SUPPRESS}]`) != null

    el.focus()
    expect(suppressed()).to.be.false
    tool.active = true
    expect(suppressed()).to.be.true
    el.blur()
    expect(suppressed()).to.be.false
    el.focus()
    expect(suppressed()).to.be.true
    tool.active = false
    expect(suppressed()).to.be.false
    tool.active = true
    expect(suppressed()).to.be.true
    view.remove()
    expect(suppressed()).to.be.false
  })

  it("should not steal focus when activated programmatically", async () => {
    const input = document.createElement("input")
    document.body.append(input)
    try {
      const {tool, el} = await mkplot({active: false})
      input.focus()
      tool.active = true
      expect(document.activeElement == input).to.be.true
      expect((el.getRootNode() as ShadowRoot).activeElement).to.be.null
    } finally {
      input.remove()
    }
  })

  it("should move focus from the toolbar to the plot when activated with its button", async () => {
    const {tool, view, el} = await mkplot({active: false})
    const toolbar_view = view.owner.get_one(view.model.toolbar)
    const [button_view] = toolbar_view.tool_button_views
    button_view.el.focus()
    button_view.tap()
    expect(tool.active).to.be.true
    expect((el.getRootNode() as ShadowRoot).activeElement == el).to.be.true
  })

  it("should show a hint only when turned on and no plot has focus", async () => {
    const a = await mkplot({active: false})
    const b = await mkplot({active: false})
    const hints = () => [a, b].map(({el}) => el.classList.contains("bk-keyboard-hint"))
    const outlined = () => [a, b].map(({el}) => el.classList.contains("bk-keyboard"))

    expect(hints()).to.be.equal([false, false])
    expect(outlined()).to.be.equal([false, false])

    a.tool.active = true
    expect(hints()).to.be.equal([true, false])
    b.tool.active = true
    expect(hints()).to.be.equal([true, true])

    a.el.focus()
    expect(hints()).to.be.equal([false, false])
    expect(outlined()).to.be.equal([true, true])
    b.el.focus()
    expect(hints()).to.be.equal([false, false])
    b.el.blur()
    expect(hints()).to.be.equal([true, true])

    // focus in a plot in which the keyboard is off doesn't count
    b.el.focus()
    b.tool.active = false
    expect(hints()).to.be.equal([true, false])
    b.tool.active = true
    expect(hints()).to.be.equal([false, false])

    b.view.remove()
    expect(hints()).to.be.equal([true, false])

    a.tool.active = false
    expect(hints()).to.be.equal([false, false])
    expect(outlined()).to.be.equal([false, false])
  })
})
