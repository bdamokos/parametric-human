"""Tyres with a cut tread, ribbed walls and raised sizes. The axle is local X."""
from bisect import bisect_right
from math import cos, hypot, sin, tau

# Strokes on a grid four wide and six high, one list of points for each.
GLYPHS = {char: [[(int(p[0]), int(p[1])) for p in stroke.split()] for stroke in strokes.split('|')] for char, strokes in {
    '0': '10 01 05 16 36 45 41 30 10', '1': '15 26 20', '2': '05 16 36 45 44 00 40', '3': '05 16 36 45 44 33 42 41 30 10 01|33 13',
    '4': '30 36 02 42', '5': '46 06 03 33 42 41 30 10 01', '6': '36 16 05 01 10 30 41 42 33 03', '7': '06 46 10',
    '8': '13 04 05 16 36 45 44 33 42 41 30 10 01 02 13 33', '9': '10 30 41 45 36 16 05 04 13 43', '.': '10 20', '-': '13 33',
    'A': '00 26 40|12 32', 'D': '00 06 26 44 42 20 00', 'E': '46 06 00 40|03 33', 'F': '00 06 46|03 33', 'I': '20 26', 'K': '00 06|46 03 40', 'L': '06 00 40',
    'M': '00 06 23 46 40', 'N': '00 06 40 46', 'O': '10 01 05 16 36 45 41 30 10', 'P': '00 06 36 45 44 33 03',
    'R': '00 06 36 45 44 33 03|23 40', 'S': '01 10 30 41 42 04 05 16 36 45', 'T': '06 46|26 20', 'U': '06 01 10 30 41 46', 'X': '00 46|06 40',
    'a': '03 34 40|32 10 01 02 34', 'g': '34 14 03 01 10 30|34 30 11', 'x': '00 44|04 40', '/': '00 46', 'k': '00 06|34 02 30', ' ': '',
}.items() if strokes}

# Blocks of one repeat on one side of the middle: distances along the crown
# from its middle to its shoulder as parts of the way, the front and back edge
# in parts of the repeat, and how far the outer end trails behind.
TREADS = {
    'sport': (38, 6.4, [(.045, .34, .04, .80, .26), (.43, .97, .10, .52, -.10), (.43, .86, .64, .98, -.10)]),
    'tour': (30, 4.8, [(.035, .44, .05, .86, .40), (.51, .97, .30, .97, .12)]),
    'compact': (42, 3.4, [(.05, .46, .08, .82, .30), (.56, .97, .30, .92, .12)]),
}


class Curve:
    """A smooth line through (axial, radial) points, by distance along it."""

    def __init__(self, points, steps=8):
        self.line = []
        for i in range(len(points)-1):
            a, b = points[i], points[i+1]
            before, after = points[max(0, i-1)], points[min(len(points)-1, i+2)]
            for j in range(steps):
                t = j/steps
                self.line.append(tuple(
                    b0*(1-t)**2*(1+2*t) + b1*t*t*(3-2*t) + m0*t*(1-t)**2/2 - m1*t*t*(1-t)/2
                    for b0, b1, m0, m1 in zip(a, b, (q-p for p, q in zip(before, b)), (q-p for p, q in zip(a, after)))))
        self.line.append(points[-1])
        self.at = [0]
        for a, b in zip(self.line, self.line[1:]):
            self.at.append(self.at[-1]+hypot(b[0]-a[0], b[1]-a[1]))
        self.length = self.at[-1]

    def __call__(self, s, lift=0):
        """The point `lift` outside the curve."""
        i = min(max(bisect_right(self.at, s)-1, 0), len(self.line)-2)
        (x0, r0), (x1, r1) = self.line[i:i+2]
        d = self.at[i+1]-self.at[i]
        t, nx, nr = (s-self.at[i])/d, -(r1-r0)/d, (x1-x0)/d
        return x0+t*(x1-x0)+lift*nx, r0+t*(r1-r0)+lift*nr


def _wall(half, seat, height):
    """The wall from the rim up: its curve, and points along it with a bead, ribs and a band for the size."""
    curve = Curve([(half*x, seat+height*y) for x, y in [(.80, 0), (.875, .16), (.95, .36), (1, .62), (.985, .84), (.955, 1)]])
    ribs = [(.045, 1.1, .032), (.14, .45, .012), (.75, .4, .012), (.80, .4, .012), (.90, .7, .020)]
    stations = sorted({i/8 for i in range(9)} | {min(1, max(0, c+k*w)) for c, _, w in ribs for k in (-1, -.5, .5, 1)})
    relief = lambda t: max(h*min(1, max(0, (1-abs(t-c)/w)/.45)) for c, h, w in ribs)
    return curve, [curve(t*curve.length, -relief(t)) for t in stations]


def letters(p, centre, side, wall, text, size, middle):
    """Raised strokes on the wall, around the angle `middle`, with their tops outwards."""
    x, y, z = centre
    unit, wide = size/6, .85*size/6
    base = .56*wall.length-size/2

    def point(u, v, lift):
        axial, r = wall(base+v*unit, -lift)
        a = middle+side*u*unit/(wall(base+size/2)[1])
        return x+side*axial, y+r*sin(a), z+r*cos(a)

    start = -(len(text)*5.6-1.6)/2
    for i, char in enumerate(text):
        for stroke in GLYPHS.get(char, ()):
            for (a, b), (c, d) in zip(stroke, stroke[1:]):
                length = hypot(c-a, d-b)
                along, across = ((c-a)/length*wide/unit/2, (d-b)/length*wide/unit/2)
                rows = []
                for lift, k in ((-.6, 1.3), (.6, .9)):
                    rows.append([point(start+5.6*i+q+k*(e*along-f*across), w+k*(e*across+f*along), lift)
                                 for q, w, e, f in ((a, b, -1, -1), (c, d, 1, -1), (c, d, 1, 1), (a, b, -1, 1))])
                p._skin('tyre', rows, smooth=False)


def tyre(p, centre, side, radius, width, seat, style):
    x, y, z = centre
    half = width/2
    count, deep, blocks = TREADS[style]
    crown = radius-deep
    shoulder = min(.19*radius, .51*half)
    height = crown-shoulder-seat
    wall, outside = _wall(half, seat, height)
    # From the middle of the crown over the shoulder down to the wall.
    top = Curve([(0, crown), (.20*half, crown-.004*shoulder), (.42*half, crown-.03*shoulder), (.62*half, crown-.12*shoulder),
                 (.78*half, crown-.30*shoulder), (.89*half, crown-.58*shoulder), (.955*half, crown-shoulder)])
    arch = [top(top.length*i/8) for i in range(8)]
    plain = [wall(wall.length*i/5) for i in range(6)]
    flanks = [[(k*a, r) for a, r in [(.66*half, seat-2), (.76*half, seat-.5), *flank, *arch[::-1]]] for k, flank in ((side, outside), (-side, plain))]
    p.lathe('tyre', centre, (1, 0, 0), flanks[0]+flanks[1][-2::-1], 96)

    # The sides of a block spread out towards its root.
    edge, pitch, root = .55, tau/count, 1.5
    for i in range(count):
        for s in (-1, 1):
            # Each side starts half a repeat after the other.
            turn = (i+(.5 if s > 0 else 0))*pitch
            for begin, end, front, back, sweep in blocks:
                begin, end = begin*top.length, end*top.length
                steps = max(1, round((end-begin)/7))
                rows = []
                stations = [(begin, edge), (begin+edge, 0), *((begin+(end-begin)*j/steps, 0) for j in range(1, steps)), (end-edge, 0), (end, edge)]
                for d, low in stations:
                    t = (d-begin)/(end-begin)
                    # The grooves run out on the wall.
                    lift = deep*min(1, (top.length*1.06-d)/(.42*top.length))
                    reach = top(d)[1]
                    a, b = (turn+(q+sweep*t)*pitch for q in (front, back))
                    row = []
                    for angle, h in ((a-root/reach, -.35), (a+low/reach, lift-edge), (a+(low+edge)/reach, lift-low),
                                     (b-(low+edge)/reach, lift-low), (b-low/reach, lift-edge), (b+root/reach, -.35)):
                        axial, r = top(d, h)
                        row.append((x+s*axial, y+r*sin(angle), z+r*cos(angle)))
                    rows.append(row)
                p._skin('tread', rows)

    letter = min(9, .30*height)
    for text, middle in ((f'{round(width/6.35)/4:.2f}-{2*seat/25.4:.0f}', 0), ('MAX 250 kPa', tau/2)):
        letters(p, centre, side, wall, text, letter, middle)
