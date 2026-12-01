''' Example showing how to zoom, pan and page a plot with the keyboard. Click on
the keyboard icon in the toolbar to turn keyboard navigation on or off.

.. bokeh-example-metadata::
    :title: Keyboard navigation
    :keywords: keyboard, tools, zoom, pan, page
    :apis: bokeh.models.KeyboardTool

'''
import numpy as np

from bokeh.plotting import figure, show

x = np.linspace(0, 100, 2000)
y = np.sin(x) + 0.1*x

plot = figure(width=700, height=350, x_range=(0, 20), tools="pan,reset,undo,redo,keyboard")
plot.line(x, y, line_width=2)

show(plot)
