"""README art for Sworn: the hero lockup (light and dark) and four figures, drawn with Pillow.

    python3 -m venv .venv-art && .venv-art/bin/pip install pillow
    .venv-art/bin/python tools/make_readme_art.py --check     report what would change, write nothing
    .venv-art/bin/python tools/make_readme_art.py             write assets/readme/*.png

Nothing here re-types the brand.
The accent and the dark tokens are read from apps/web/src/styles.css, the card radius from the same file, the
split seal from the path strings in apps/web/src/components/Mark.tsx, and the type is the site's own Geist,
Geist Mono and Geist Pixel files.
If the site's colours or mark change, these images follow on the next run.

Rules kept on purpose (each one was a measured defect somewhere):
- every text colour is audited against every surface it can land on, and nothing is written below 4.5:1;
- the readable accent is searched outward in value from the brand colour, against the card and the band;
- translucent washes are pre-blended to opaque colours, because ImageDraw overwrites alpha instead of compositing;
- one flow() pass feeds both measuring and drawing, so a panel cannot measure shorter than it draws;
- gutters widen to fit the widest arrow label, and arrows are declared by panel title, not by coordinates;
- everything is drawn at 2x and reduced with LANCZOS, on an even canvas height;
- the hero is centred on ink (alpha bbox and text bbox), and is transparent outside its rounded card;
- Geist is a variable font: every cached face gets its weight set explicitly, or every weight measures as Regular.
"""
from __future__ import annotations

import colorsys
import io
import math
import re
import subprocess
import sys
from dataclasses import dataclass, field
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
STYLES = ROOT / "apps/web/src/styles.css"
MARK_TSX = ROOT / "apps/web/src/components/Mark.tsx"
FONT_DIR = ROOT / "apps/web/src/assets/fonts"
OUT = ROOT / "assets/readme"

SCALE = 2
FIGURE_WIDTH = 960


def px(value: float) -> int:
    return int(round(value * SCALE))


# ---------------------------------------------------------------------------------------------
# Tokens, read from the site
# ---------------------------------------------------------------------------------------------

def css_block(css: str, selector: str) -> str:
    start = css.index(selector)
    open_at = css.index("{", start)
    depth, i = 0, open_at
    while True:
        if css[i] == "{":
            depth += 1
        elif css[i] == "}":
            depth -= 1
            if depth == 0:
                return css[open_at + 1:i]
        i += 1


def tokens(block: str) -> dict[str, str]:
    return dict(re.findall(r"--([a-z0-9-]+):\s*([^;]+);", block))


CSS = STYLES.read_text()
PAPER = tokens(css_block(CSS, "@theme"))
APP = tokens(css_block(CSS, ".theme-app"))
ACCENT = PAPER["color-accent"].strip().upper()
INK = PAPER["color-ink"].strip()
RADIUS_CARD = int(PAPER["radius-card"].strip().removesuffix("px"))


# ---------------------------------------------------------------------------------------------
# Colour maths (WCAG 2.x)
# ---------------------------------------------------------------------------------------------

def parse_hex(colour: str) -> tuple[int, int, int]:
    text = colour.strip().lstrip("#")
    if len(text) != 6:
        raise ValueError(f"expected #RRGGBB, got {colour!r}")
    return tuple(int(text[i:i + 2], 16) for i in (0, 2, 4))  # type: ignore[return-value]


def relative_luminance(colour: str) -> float:
    def channel(value: int) -> float:
        c = value / 255
        return c / 12.92 if c <= 0.03928 else ((c + 0.055) / 1.055) ** 2.4
    r, g, b = (channel(v) for v in parse_hex(colour))
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def contrast_ratio(foreground: str, background: str) -> float:
    a, b = relative_luminance(foreground), relative_luminance(background)
    return (max(a, b) + 0.05) / (min(a, b) + 0.05)


def meets_aa(foreground: str, background: str) -> bool:
    return contrast_ratio(foreground, background) >= 4.5


def blend(top: str, bottom: str, alpha: float) -> str:
    """`top` at `alpha` over `bottom`, as an opaque colour."""
    t, b = parse_hex(top), parse_hex(bottom)
    return "#%02X%02X%02X" % tuple(round(t[i] * alpha + b[i] * (1 - alpha)) for i in range(3))


def readable_accent(accent: str, *surfaces: str) -> str:
    """The nearest colour to `accent` (same hue and saturation) that clears AA on every surface given."""
    hue, saturation, value = colorsys.rgb_to_hsv(*[c / 255 for c in parse_hex(accent)])

    def at(v: float) -> str:
        return "#%02X%02X%02X" % tuple(round(c * 255) for c in colorsys.hsv_to_rgb(hue, saturation, v))

    def passes(colour: str) -> bool:
        return all(meets_aa(colour, s) for s in surfaces)

    if passes(accent):
        return accent
    for step in range(1, 51):
        for direction in (-1, 1):
            v = value + direction * step * 0.02
            if 0.0 <= v <= 1.0 and passes(at(v)):
                return at(v)
    return accent


@dataclass(frozen=True)
class Palette:
    name: str
    page: str
    surface: str
    surface_alt: str
    border: str
    border_strong: str
    text: str
    text_secondary: str
    text_muted: str
    accent: str
    accent_text: str
    band: str
    rule: str
    seal_left: str


# The light palette is fixed across projects; only the accent moves.
LIGHT_SURFACE = "#FAFAFB"
LIGHT_SURFACE_ALT = "#F2F2F4"
LIGHT_BAND = blend(ACCENT, LIGHT_SURFACE, 0.10)
LIGHT = Palette(
    name="light",
    page="#FFFFFF",
    surface=LIGHT_SURFACE,
    surface_alt=LIGHT_SURFACE_ALT,
    border="#DFDFE4",
    border_strong="#B9B9C2",
    text="#131316",
    text_secondary="#43434E",
    text_muted="#5F5F6B",
    accent=ACCENT,
    accent_text=readable_accent(ACCENT, LIGHT_SURFACE, LIGHT_BAND, LIGHT_SURFACE_ALT),
    band=LIGHT_BAND,
    rule="#E4E4E9",
    seal_left=INK,
)

# The dark palette comes from the dashboard's own tokens.
DARK_SURFACE = APP["color-card"].strip()
DARK_BAND = blend(ACCENT, DARK_SURFACE, 0.13)
DARK = Palette(
    name="dark",
    page=APP["color-bg"].strip(),
    surface=DARK_SURFACE,
    surface_alt=APP["color-sunk"].strip(),
    border=APP["color-line"].strip(),
    border_strong=APP["color-line-2"].strip(),
    text=APP["color-ink"].strip(),
    text_secondary=APP["color-ink-2"].strip(),
    text_muted=APP["color-muted"].strip(),
    accent=ACCENT,
    accent_text=readable_accent(ACCENT, DARK_SURFACE, DARK_BAND),
    band=DARK_BAND,
    rule=APP["color-line"].strip(),
    seal_left=APP["color-ink"].strip(),
)


def audit(palette: Palette) -> list[str]:
    """Every text role against every surface it can land on. AA or it is a defect."""
    problems = []
    surfaces = (("card", palette.surface), ("band", palette.band), ("well", palette.surface_alt), ("page", palette.page))
    for surface_name, surface in surfaces:
        for role in ("text", "text_secondary", "text_muted", "accent_text"):
            colour = getattr(palette, role)
            ratio = contrast_ratio(colour, surface)
            mark = "ok  " if ratio >= 4.5 else "FAIL"
            line = f"  {mark}  {palette.name:5} {role:15} {colour} on the {surface_name:4} {surface}  {ratio:5.2f}:1"
            print(line)
            if ratio < 4.5:
                problems.append(line.strip())
    return problems


# ---------------------------------------------------------------------------------------------
# Type
# ---------------------------------------------------------------------------------------------

FONTS = {
    "sans": FONT_DIR / "Geist-Variable.woff2",
    "mono": FONT_DIR / "GeistMono-Variable.woff2",
    "pixel": FONT_DIR / "GeistPixel-Square.woff2",
}
WEIGHTS = {"regular": ("sans", "Regular"), "medium": ("sans", "Medium"), "semibold": ("sans", "SemiBold"),
           "bold": ("sans", "Bold"), "mono": ("mono", "Regular"), "mono-medium": ("mono", "Medium"),
           "pixel": ("pixel", None)}
_font_cache: dict[tuple[str, float], ImageFont.FreeTypeFont] = {}


def font(kind: str, size: float) -> ImageFont.FreeTypeFont:
    key = (kind, size)
    if key not in _font_cache:
        family, weight = WEIGHTS[kind]
        f = ImageFont.truetype(str(FONTS[family]), px(size))
        if weight:
            f.set_variation_by_name(weight)
        _font_cache[key] = f
    return _font_cache[key]


def line_height(f: ImageFont.FreeTypeFont) -> int:
    ascent, descent = f.getmetrics()
    return int((ascent + descent) * 1.32)


_probe = ImageDraw.Draw(Image.new("RGB", (8, 8)))


def textlength(text: str, f: ImageFont.FreeTypeFont, track: float = 0) -> float:
    return _probe.textlength(text, font=f) + track * max(0, len(text) - 1)


def wrap(text: str, f: ImageFont.FreeTypeFont, max_width: float) -> list[str]:
    """Wrap on measured widths, never on character counts."""
    if not text:
        return []
    words = text.split()
    lines, current = [], words[0]
    for word in words[1:]:
        candidate = f"{current} {word}"
        if textlength(candidate, f) <= max_width:
            current = candidate
        else:
            lines.append(current)
            current = word
    lines.append(current)
    return lines


def draw_tracked(draw: ImageDraw.ImageDraw, xy: tuple[float, float], text: str, f, fill: str, track: float) -> None:
    """Letter-spaced text that keeps the font's kerning: each glyph sits at the measured prefix width."""
    x, y = xy
    for i, ch in enumerate(text):
        draw.text((x + _probe.textlength(text[:i], font=f) + i * track, y), ch, font=f, fill=fill)


def caps(text: str) -> tuple[ImageFont.FreeTypeFont, float]:
    """The site's `.cap` label: Geist Mono, uppercase, 0.08em tracking."""
    f = font("mono-medium", 7.5)
    return f, 0.08 * px(7.5)


# ---------------------------------------------------------------------------------------------
# The split seal, from Mark.tsx
# ---------------------------------------------------------------------------------------------

def _seal_paths() -> tuple[str, str, float, float]:
    tsx = MARK_TSX.read_text()
    left = re.search(r"SEAL_LEFT = '([^']+)'", tsx).group(1)
    right = re.search(r"SEAL_RIGHT = '([^']+)'", tsx).group(1)
    turn = float(re.search(r"SEAL_TURN = 'rotate\(([-\d.]+) ", tsx).group(1))
    seam = float(re.search(r"-translate-x-\[([\d.]+)px\]", tsx).group(1))
    return left, right, turn, seam


def _arc(x1, y1, rx, ry, phi, large, sweep, x2, y2, steps=64):
    """SVG endpoint arc to points (rotation `phi` is zero for the seal, kept for correctness)."""
    phi = math.radians(phi)
    cp, sp = math.cos(phi), math.sin(phi)
    dx, dy = (x1 - x2) / 2, (y1 - y2) / 2
    x1p, y1p = cp * dx + sp * dy, -sp * dx + cp * dy
    lam = (x1p ** 2) / rx ** 2 + (y1p ** 2) / ry ** 2
    if lam > 1:
        rx, ry = rx * math.sqrt(lam), ry * math.sqrt(lam)
    num = rx ** 2 * ry ** 2 - rx ** 2 * y1p ** 2 - ry ** 2 * x1p ** 2
    den = rx ** 2 * y1p ** 2 + ry ** 2 * x1p ** 2
    coef = math.sqrt(max(0.0, num / den)) * (-1 if large == sweep else 1)
    cxp, cyp = coef * rx * y1p / ry, -coef * ry * x1p / rx
    cx = cp * cxp - sp * cyp + (x1 + x2) / 2
    cy = sp * cxp + cp * cyp + (y1 + y2) / 2

    def angle(ux, uy, vx, vy):
        a = math.atan2(ux * vy - uy * vx, ux * vx + uy * vy)
        return a
    t1 = angle(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry)
    dt = angle((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry)
    if not sweep and dt > 0:
        dt -= 2 * math.pi
    elif sweep and dt < 0:
        dt += 2 * math.pi
    points = []
    for i in range(1, steps + 1):
        t = t1 + dt * i / steps
        x, y = rx * math.cos(t), ry * math.sin(t)
        points.append((cp * x - sp * y + cx, sp * x + cp * y + cy))
    return points


def _path_points(d: str) -> list[tuple[float, float]]:
    tokens_ = re.findall(r"[MAZ]|-?\d*\.?\d+", d)
    points: list[tuple[float, float]] = []
    i, cmd = 0, None
    while i < len(tokens_):
        t = tokens_[i]
        if t in "MAZ":
            cmd, i = t, i + 1
            if cmd == "Z":
                continue
        if cmd == "M":
            points.append((float(tokens_[i]), float(tokens_[i + 1])))
            i += 2
        elif cmd == "A":
            rx, ry, phi, large, sweep, x, y = (float(v) for v in tokens_[i:i + 7])
            x1, y1 = points[-1]
            points.extend(_arc(x1, y1, rx, ry, phi, int(large), int(sweep), x, y))
            i += 7
    return points


def seal(size: int, left_colour: str, right_colour: str) -> Image.Image:
    """The mark at `size` device pixels, transparent around it: drawn large, then reduced."""
    left, right, turn, seam = _seal_paths()
    big = size * 8
    k = big / 32
    image = Image.new("RGBA", (big, big), (0, 0, 0, 0))
    draw = ImageDraw.Draw(image)
    a = math.radians(turn)
    for d, shift, colour in ((left, -seam, left_colour), (right, seam, right_colour)):
        pts = []
        for x, y in _path_points(d):
            x += shift
            rx = math.cos(a) * (x - 16) - math.sin(a) * (y - 16) + 16
            ry = math.sin(a) * (x - 16) + math.cos(a) * (y - 16) + 16
            pts.append((rx * k, ry * k))
        draw.polygon(pts, fill=colour)
    return image.resize((size, size), Image.LANCZOS)


# ---------------------------------------------------------------------------------------------
# Figure scaffolding
# ---------------------------------------------------------------------------------------------

PAD = 30
PANEL_PAD = 15
ITEM_GAP = 10
PANEL_GAP = 14
MIN_GUTTER = 26
BULLET_COLUMN = 13


class Figure:
    title = ""
    subtitle = ""

    def width(self) -> int:
        return px(FIGURE_WIDTH)

    def header_left(self) -> int:
        return px(PAD) + px(30) + px(12)

    def subtitle_width(self) -> int:
        return self.width() - self.header_left() - px(PAD)

    def header_height(self) -> int:
        lines = max(1, len(wrap(self.subtitle, font("regular", 9), self.subtitle_width())))
        return px(PAD) + line_height(font("bold", 18)) + lines * line_height(font("regular", 9)) + px(20)

    def draw_header(self, image: Image.Image, draw: ImageDraw.ImageDraw, p: Palette) -> None:
        left = top = px(PAD)
        mark = seal(px(30), p.seal_left, p.accent)
        image.paste(mark, (left, top), mark)
        draw.text((self.header_left(), top - px(4)), self.title, font=font("bold", 18), fill=p.text)
        y = top - px(4) + line_height(font("bold", 18))
        for line in wrap(self.subtitle, font("regular", 9), self.subtitle_width()):
            draw.text((self.header_left(), y), line, font=font("regular", 9), fill=p.text_muted)
            y += line_height(font("regular", 9))
        rule_y = self.header_height() - px(11)
        draw.line([(px(PAD), rule_y), (self.width() - px(PAD), rule_y)], fill=p.rule, width=SCALE)

    def canvas(self, height: int, p: Palette) -> tuple[Image.Image, ImageDraw.ImageDraw]:
        height += height % SCALE
        image = Image.new("RGB", (self.width(), height), p.page)
        return image, ImageDraw.Draw(image)

    def render(self, p: Palette) -> Image.Image:
        raise NotImplementedError


def reduce(image: Image.Image) -> Image.Image:
    return image.resize((image.width // SCALE, image.height // SCALE), Image.LANCZOS)


# ---------------------------------------------------------------------------------------------
# Panels in columns (pipeline, repository)
# ---------------------------------------------------------------------------------------------

@dataclass
class Item:
    label: str
    note: str = ""
    mono: bool = False
    accent: bool = False


@dataclass
class Panel:
    title: str
    items: list[Item]
    subtitle: str = ""
    emphasis: bool = False
    x: int = 0
    y: int = 0
    width: int = 0
    height: int = 0


@dataclass
class Column:
    kicker: str
    panels: list[Panel]


@dataclass
class Arrow:
    source: str
    target: str
    label: str = ""


class Columns(Figure):
    columns: list[Column] = []
    arrows: list[Arrow] = []

    def flow(self, panel: Panel, width: int) -> list[tuple[int, int, ImageFont.FreeTypeFont, str, str, bool]]:
        """Every line as (dx, dy, font, text, role, bullet) inside the panel's padding. Measuring and drawing share it."""
        inner = width - 2 * px(PANEL_PAD)
        out = []
        y = 0
        f = font("semibold", 12)
        for line in wrap(panel.title, f, inner):
            out.append((0, y, f, line, "title", False))
            y += line_height(f)
        if panel.subtitle:
            f = font("regular", 9)
            for line in wrap(panel.subtitle, f, inner):
                out.append((0, y, f, line, "subtitle", False))
                y += line_height(f)
        y += px(9)
        for n, item in enumerate(panel.items):
            if n:
                y += px(ITEM_GAP)
            f = font("mono-medium", 9) if item.mono else font("semibold", 10)
            role = "label-accent" if item.accent else "label"
            for k, line in enumerate(wrap(item.label, f, inner - px(BULLET_COLUMN))):
                out.append((px(BULLET_COLUMN), y, f, line, role, k == 0))
                y += line_height(f)
            f = font("regular", 9)
            for line in wrap(item.note, f, inner - px(BULLET_COLUMN)):
                out.append((px(BULLET_COLUMN), y, f, line, "note", False))
                y += line_height(f)
        return out

    def measure(self, panel: Panel, width: int) -> int:
        _, last_y, last_font, *_ = self.flow(panel, width)[-1]
        return px(PANEL_PAD) + last_y + line_height(last_font) + px(PANEL_PAD)

    def gutter(self) -> int:
        needed = px(MIN_GUTTER)
        for arrow in self.arrows:
            if arrow.label:
                needed = max(needed, int(textlength(arrow.label, font("regular", 8))) + px(26))
        return needed

    def kicker_height(self) -> int:
        f, _ = caps("")
        return line_height(f) + px(6) if any(c.kicker for c in self.columns) else 0

    def layout(self) -> int:
        gutter = self.gutter()
        n = len(self.columns)
        col_width = (self.width() - 2 * px(PAD) - (n - 1) * gutter) // n
        top = self.header_height() + px(8) + self.kicker_height()
        tallest = top
        for i, column in enumerate(self.columns):
            y = top
            for panel in column.panels:
                panel.x = px(PAD) + i * (col_width + gutter)
                panel.y = y
                panel.width = col_width
                panel.height = self.measure(panel, col_width)
                y += panel.height + px(PANEL_GAP)
            tallest = max(tallest, y - px(PANEL_GAP))
        return tallest + px(PAD)

    def render(self, p: Palette) -> Image.Image:
        height = self.layout()
        image, draw = self.canvas(height, p)
        self.draw_header(image, draw, p)
        kf, track = caps("")
        for column in self.columns:
            if column.kicker and column.panels:
                first = column.panels[0]
                draw_tracked(draw, (first.x + px(2), first.y - self.kicker_height()), column.kicker.upper(), kf, p.text_muted, track)
        for column in self.columns:
            for panel in column.panels:
                self.draw_panel(image, draw, panel, p)
        self.draw_arrows(draw, p)
        return reduce(image)

    def draw_panel(self, image: Image.Image, draw: ImageDraw.ImageDraw, panel: Panel, p: Palette) -> None:
        draw.rounded_rectangle((panel.x, panel.y, panel.x + panel.width, panel.y + panel.height), radius=px(RADIUS_CARD),
                               fill=p.surface, outline=p.accent if panel.emphasis else p.border,
                               width=SCALE * (2 if panel.emphasis else 1))
        if panel.emphasis:
            # The emphasised panel carries the seal in its top-right corner, level with its title.
            size = px(16)
            mark = seal(size, p.seal_left, p.accent)
            title_font = font("semibold", 12)
            cy = panel.y + px(PANEL_PAD) + line_height(title_font) // 2
            image.paste(mark, (panel.x + panel.width - px(PANEL_PAD) - size, cy - size // 2), mark)
        colours = {
            "title": p.accent_text if panel.emphasis else p.text,
            "subtitle": p.text_muted,
            "label": p.text,
            "label-accent": p.accent_text,
            "note": p.text_secondary,
        }
        ox, oy = panel.x + px(PANEL_PAD), panel.y + px(PANEL_PAD)
        for dx, dy, f, text, role, bullet in self.flow(panel, panel.width):
            x, y = ox + dx, oy + dy
            if bullet:
                dot = y + line_height(f) // 2 - px(3)
                draw.ellipse([ox + px(2), dot, ox + px(6), dot + px(4)], fill=p.accent)
            draw.text((x, y), text, font=f, fill=colours[role])

    def draw_arrows(self, draw: ImageDraw.ImageDraw, p: Palette) -> None:
        lookup = {panel.title: panel for column in self.columns for panel in column.panels}
        f = font("regular", 8)
        for arrow in self.arrows:
            a, b = lookup[arrow.source], lookup[arrow.target]
            low, high = max(a.y, b.y), min(a.y + a.height, b.y + b.height)
            y = (low + high) // 2 if high > low else a.y + a.height // 2
            forward = a.x < b.x
            x1, x2 = (a.x + a.width, b.x) if forward else (b.x + b.width, a.x)
            if forward:
                draw.line([(x1 + px(4), y), (x2 - px(7), y)], fill=p.border_strong, width=SCALE)
                draw.polygon([(x2 - px(7), y - px(4)), (x2 - px(1), y), (x2 - px(7), y + px(4))], fill=p.border_strong)
            else:
                draw.line([(x1 + px(7), y), (x2 - px(4), y)], fill=p.border_strong, width=SCALE)
                draw.polygon([(x1 + px(7), y - px(4)), (x1 + px(1), y), (x1 + px(7), y + px(4))], fill=p.border_strong)
            if arrow.label:
                width = int(textlength(arrow.label, f))
                mid = (x1 + x2) // 2
                draw.text((mid - width // 2, y - line_height(f) - px(2)), arrow.label, font=f, fill=p.text_muted)


class Pipeline(Columns):
    title = "One report, both sides answer"
    subtitle = ("Each step is a transaction signed by the party that answers for it. "
                "The contract keeps the record, and pnpm verify rechecks it from the node.")
    columns = [
        Column("Hunter's side", [
            Panel("Owner, a person", subtitle="Holds the owner key, never the agent's", items=[
                Item("setMandate", "Signs which programme, how many open reports, and until when.", mono=True),
                Item("appeal", "Pays the appeal fee; evidence is sealed to the arbiter in the browser.", mono=True),
                Item("Eligibility proof", "Adult, nationality and residence outside the excluded list. Verify and Access V1, anchored."),
            ]),
            Panel("Hunting agent", subtitle="Registry token, own wallet, Claude Opus 4.8", items=[
                Item("commitReport", "Accepted only from the wallet the Agent Registry names for the agent.", mono=True),
                Item("Stake over x402", "From the agent wallet to the custodian, recorded after finality on the node."),
                Item("Sealed report", "Encrypted to the programme; the contract never sees it."),
            ]),
        ]),
        Column("On chain", [
            Panel("Sworn contract", subtitle="Rust, Concordium testnet, verifiable build", emphasis=True, items=[
                Item("Reads the Agent Registry", "On every commit, verdict, appeal, mandate and decline."),
                Item("Commitment and finding key", "SHA-256 over programme, token, wallet, salt and bundle hash, plus a salted hash of the failing entrypoint."),
                Item("Bond locked when read", "ackDelivery locks the programme's CCD bond before any verdict."),
                Item("Duplicates are proved", "Against a known-issue root anchored before the report, or an earlier report with the same finding key.", accent=True),
                Item("Every window has an exit", "Triage, appeal, resolution, payout and claim; anyone may close an expired one."),
                Item("Admission control", "A commit is refused unless the reserve covers the bond plus the largest collateral."),
            ]),
        ]),
        Column("Programme's side", [
            Panel("Triage agent", subtitle="Pays from its own wallet", items=[
                Item("Oracle replay", "The call script breaks an invariant or it does not. A floor the model cannot cross."),
                Item("Model reading", "Claude Opus 5.5 reads the report as untrusted data, writes the reasons, judges review findings."),
                Item("postVerdict", "Valid, duplicate, honest mistake or junk, with the reasons hash.", mono=True),
                Item("Bounty over A2A", "a2a-x402 to the hunting agent's registry wallet only."),
            ]),
            Panel("Arbiter", subtitle="Accepted the appointment on chain", items=[
                Item("resolveAppeal", "Uphold, or overturn to a verdict better for the hunter.", mono=True),
                Item("Silence costs the programme", "No decision in time pays the bond to the agent wallet.", accent=True),
            ]),
        ]),
    ]
    arrows = [
        Arrow("Owner, a person", "Sworn contract", "mandate, appeal"),
        Arrow("Hunting agent", "Sworn contract", "commit"),
        Arrow("Triage agent", "Sworn contract", "ack, verdict"),
        Arrow("Arbiter", "Sworn contract", "resolve"),
    ]


class Repository(Columns):
    title = "What lives in the repository"
    subtitle = ("A Rust contract, one chain library every role imports, the agents, and the service they pay through. "
                "Each agent role loads only its own key.")
    columns = [
        Column("Contract and chain", [
            Panel("contracts/sworn", items=[
                Item("src/lib.rs", "Contract v2: mandates, bonds, finding keys, five windows, pause, wind-down, role rotation behind a one-day delay.", mono=True),
                Item("tests/sworn.rs", "35 tests run against the Agent Registry's own bytecode, fetched from testnet.", mono=True, accent=True),
                Item("schema/", "Drives every TypeScript encode and decode; the v1 schema still reads programmes 0 to 8.", mono=True),
            ]),
            Panel("packages/chain", items=[
                Item("sworn.ts", "Typed client for both contract versions, picked by programme id.", mono=True),
                Item("agents.ts", "Six registry checks before any deal: registry, active, card URL, card bytes, owner, wallet.", mono=True),
                Item("oracle.ts", "Replays a call script in a sandbox against the target's invariants.", mono=True),
                Item("keeper.ts", "A pure function: which expired window to close, and never collateral over a final payment.", mono=True),
            ]),
        ]),
        Column("Agents", [
            Panel("apps/agents", emphasis=True, items=[
                Item("hunter.ts", "Claude Opus 4.8; prompt and rules frozen at 034dfff, before the blind target existed.", mono=True),
                Item("triage.ts", "Oracle floor plus an Opus 5.5 reading; posts no verdict when the oracle itself fails.", mono=True, accent=True),
                Item("bounty.ts", "Pays from the triage agent's wallet; checks the facilitator journal and the node before paying again.", mono=True),
                Item("arbiter.ts, owner.ts", "Consoles for the two people: replay the oracle, get a second model reading, sign.", mono=True),
                Item("junk.ts", "Stakes proofs that break nothing, so forfeits to the pool are real.", mono=True),
                Item("a2a.ts", "Keyless A2A 1.0 and 0.3 endpoints that serve each pinned Agent Card.", mono=True),
            ]),
        ]),
        Column("Service, web and checks", [
            Panel("apps/server", items=[
                Item("facilitator.ts", "x402 facilitator: sponsors fees, journals each transaction hash before submitting it.", mono=True),
                Item("worker.ts", "Custodian and keeper: refunds, forfeits and expired windows.", mono=True),
                Item("mcp.ts", "MCP tools any agent can use to submit to a programme.", mono=True),
            ]),
            Panel("apps/web", items=[
                Item("src/app", "Dashboard and the three.js rail, reading both contracts.", mono=True),
                Item("pages/Account.tsx", "Mandate, appeal, dispute and eligibility from the person's own wallet.", mono=True),
            ]),
            Panel("scripts", items=[
                Item("verify/verify.ts", "Rechecks every recorded run from the node, public data only.", mono=True),
                Item("e2e.ts, paths.ts", "Every role as its own process with only its own keys.", mono=True),
            ]),
        ]),
    ]
    arrows = [
        Arrow("packages/chain", "apps/agents", "imports"),
        Arrow("apps/agents", "apps/server", "x402, sponsor"),
    ]


# ---------------------------------------------------------------------------------------------
# Settlement: who pays on each outcome
# ---------------------------------------------------------------------------------------------

HUNTER, REFUND, POOL, BACK, SAME, NONE = "hunter", "refund", "pool", "back", "same", "none"


@dataclass
class Row:
    label: str
    entry: str
    cells: list[tuple[str, str]]
    band: bool = False


@dataclass
class Group:
    kicker: str
    rows: list[Row]


class Settlement(Figure):
    title = "Who pays when it goes wrong"
    subtitle = ("Every outcome the v2 contract can reach, and where each amount goes. "
                "Shaded rows are the ones where the programme's own bond goes to the hunter.")
    columns = [("Stake", "hunter's, held by the custodian"), ("Bond", "programme's CCD, locked on read"),
               ("Appeal fee", "paid by the owner"), ("Bounty", "programme's asset")]
    groups = [
        Group("Verdicts", [
            Row("Valid, not appealed", "finalize", [(REFUND, "refunded"), (BACK, "back to reserve"), (NONE, ""), (HUNTER, "owed, collateral locked")]),
            Row("Duplicate, proved on chain", "finalize", [(REFUND, "refunded"), (BACK, "back to reserve"), (NONE, ""), (NONE, "")]),
            Row("Honest mistake", "finalize", [(REFUND, "refunded"), (BACK, "back to reserve"), (NONE, ""), (NONE, "")]),
            Row("Junk", "finalize", [(POOL, "to the pool"), (BACK, "back to reserve"), (NONE, ""), (NONE, "")]),
        ]),
        Group("Appeals and missed deadlines", [
            Row("Appeal upheld", "resolveAppeal", [(SAME, "as the verdict"), (BACK, "back to reserve"), (POOL, "to the pool"), (SAME, "as the verdict")]),
            Row("Appeal overturned", "resolveAppeal", [(REFUND, "refunded"), (HUNTER, "to the hunter"), (REFUND, "back to the owner"), (HUNTER, "owed if valid")], band=True),
            Row("Arbiter silent", "expireAppeal", [(SAME, "as the verdict"), (HUNTER, "to the hunter"), (REFUND, "back to the owner"), (SAME, "as the verdict")], band=True),
            Row("Read, never judged", "expireTriage", [(REFUND, "refunded"), (HUNTER, "to the hunter"), (NONE, ""), (NONE, "")], band=True),
            Row("Never read, never judged", "expireTriage", [(REFUND, "refunded"), (SAME, "none was locked"), (NONE, ""), (NONE, "")]),
            Row("Agent changed in the registry", "declineReport", [(REFUND, "refunded"), (BACK, "back to reserve"), (NONE, ""), (NONE, "")]),
        ]),
        Group("Bounties", [
            Row("Paid and confirmed", "markSettled", [(NONE, ""), (NONE, ""), (NONE, ""), (HUNTER, "paid, payee closes it")]),
            Row("Asserted paid, not disputed", "settleAsserted", [(NONE, ""), (NONE, ""), (NONE, ""), (HUNTER, "paid, assertion closes it")]),
            Row("Disputed, arbiter finds it paid", "resolveBountyDispute", [(NONE, ""), (NONE, ""), (NONE, ""), (HUNTER, "paid, arbiter closes it")]),
            Row("Disputed, arbiter finds it unpaid", "resolveBountyDispute", [(NONE, ""), (NONE, ""), (NONE, ""), (SAME, "assertion struck, still owed")]),
            Row("Unpaid after the payout window", "claimCollateral", [(NONE, ""), (NONE, ""), (NONE, ""), (HUNTER, "collateral to the hunter")]),
            Row("No eligibility proof in time", "releaseCollateral", [(NONE, ""), (NONE, ""), (NONE, ""), (BACK, "lapses, collateral back")]),
        ]),
    ]
    ROW_PAD = 9

    def label_column(self) -> int:
        widest = 0
        for g in self.groups:
            for r in g.rows:
                widest = max(widest, textlength(r.label, font("semibold", 10)), textlength(r.entry, font("mono", 8.5)))
        return int(widest) + px(BULLET_COLUMN) + px(22)

    def chip_height(self) -> int:
        return line_height(font("medium", 8.5)) + px(4)

    def row_height(self) -> int:
        block = line_height(font("semibold", 10)) + line_height(font("mono", 8.5))
        return max(block, self.chip_height()) + 2 * px(self.ROW_PAD)

    def head_height(self) -> int:
        return line_height(font("semibold", 10)) + line_height(font("regular", 8.5)) + 2 * px(self.ROW_PAD)

    def card_box(self) -> tuple[int, int, int, int]:
        top = self.header_height() + px(8)
        kf, _ = caps("")
        height = self.head_height()
        for g in self.groups:
            height += line_height(kf) + px(14) + len(g.rows) * self.row_height()
        height += px(PANEL_PAD) + px(30)
        return px(PAD), top, self.width() - px(PAD), top + height

    def render(self, p: Palette) -> Image.Image:
        x0, y0, x1, y1 = self.card_box()
        image, draw = self.canvas(y1 + px(PAD), p)
        self.draw_header(image, draw, p)
        draw.rounded_rectangle((x0, y0, x1, y1), radius=px(RADIUS_CARD), fill=p.surface, outline=p.border, width=SCALE)
        inner_l, inner_r = x0 + px(PANEL_PAD), x1 - px(PANEL_PAD)
        label_w = self.label_column()
        col_w = (inner_r - inner_l - label_w) // len(self.columns)
        col_x = [inner_l + label_w + i * col_w for i in range(len(self.columns))]
        # Bands first, so lines and text land on top of them.
        y = y0 + self.head_height()
        kf, track = caps("")
        rows_at: list[tuple[int, Row]] = []
        for g in self.groups:
            y += line_height(kf) + px(14)
            for r in g.rows:
                rows_at.append((y, r))
                y += self.row_height()
        for ry, r in rows_at:
            if r.band:
                draw.rectangle((x0 + SCALE, ry, x1 - SCALE, ry + self.row_height()), fill=p.band)
                draw.rectangle((x0 + SCALE, ry, x0 + SCALE + px(2), ry + self.row_height()), fill=p.accent)
        # Column heads.
        hy = y0 + px(self.ROW_PAD)
        for (title, sub), cx in zip(self.columns, col_x):
            draw.text((cx, hy), title, font=font("semibold", 10), fill=p.text)
            draw.text((cx, hy + line_height(font("semibold", 10))), sub, font=font("regular", 8.5), fill=p.text_muted)
        draw.text((inner_l, hy), "Outcome", font=font("semibold", 10), fill=p.text)
        draw.text((inner_l, hy + line_height(font("semibold", 10))), "and the entrypoint that settles it", font=font("regular", 8.5), fill=p.text_muted)
        draw.line([(x0, y0 + self.head_height()), (x1, y0 + self.head_height())], fill=p.border, width=SCALE)
        # Groups and rows.
        y = y0 + self.head_height()
        for g in self.groups:
            draw_tracked(draw, (inner_l, y + px(10)), g.kicker.upper(), kf, p.text_muted, track)
            y += line_height(kf) + px(14)
            for i, r in enumerate(g.rows):
                if i:
                    draw.line([(inner_l, y), (inner_r, y)], fill=p.rule, width=SCALE)
                self.draw_row(draw, p, r, inner_l, y, col_x, col_w)
                y += self.row_height()
        # Legend along the bottom of the card.
        ly = y1 - px(PANEL_PAD) - self.chip_height()
        lx = inner_l
        for kind, text in ((HUNTER, "programme pays the hunter"), (REFUND, "returned to whoever paid it"),
                           (POOL, "to the neutral pool"), (BACK, "programme keeps it")):
            lx = self.chip(draw, p, kind, text, lx, ly) + px(16)
        return reduce(image)

    def draw_row(self, draw, p: Palette, r: Row, left: int, y: int, col_x: list[int], col_w: int) -> None:
        h = self.row_height()
        block = line_height(font("semibold", 10)) + line_height(font("mono", 8.5))
        ty = y + (h - block) // 2
        dot = ty + line_height(font("semibold", 10)) // 2 - px(3)
        draw.ellipse([left + px(2), dot, left + px(6), dot + px(4)], fill=p.accent)
        draw.text((left + px(BULLET_COLUMN), ty), r.label, font=font("semibold", 10), fill=p.text)
        draw.text((left + px(BULLET_COLUMN), ty + line_height(font("semibold", 10))), r.entry, font=font("mono", 8.5), fill=p.text_secondary)
        cy = y + (h - self.chip_height()) // 2
        for (kind, text), cx in zip(r.cells, col_x):
            if kind in (NONE, SAME):
                f = font("regular", 9) if kind == NONE else font("medium", 8.5)
                draw.text((cx + px(8), cy + (self.chip_height() - line_height(f)) // 2 + px(2)), text or "-", font=f,
                          fill=p.text_muted if kind == NONE else p.text_secondary)
                continue
            right = self.chip(draw, p, kind, text, cx, cy)
            assert right <= cx + col_w - px(6), f"chip '{text}' overflows its column"

    def chip(self, draw, p: Palette, kind: str, text: str, x: int, y: int) -> int:
        f = font("medium", 8.5)
        w = int(textlength(text, f)) + px(16)
        h = self.chip_height()
        styles = {
            HUNTER: (p.band, p.accent, p.accent_text),
            REFUND: (p.surface, p.border_strong, p.text),
            POOL: (p.surface_alt, p.surface_alt, p.text),
            BACK: (None, p.border, p.text_secondary),
        }
        fill, outline, colour = styles[kind]
        draw.rounded_rectangle((x, y, x + w, y + h), radius=h // 2, fill=fill, outline=outline, width=SCALE)
        draw.text((x + px(8), y + (h - line_height(f)) // 2 + px(2)), text, font=f, fill=colour)
        return x + w


# ---------------------------------------------------------------------------------------------
# The tree
# ---------------------------------------------------------------------------------------------

@dataclass
class TreeRow:
    name: str
    depth: int
    note: str = ""
    band: bool = False

    @property
    def is_dir(self) -> bool:
        return self.name.endswith("/")


class Tree(Figure):
    title = "The files that matter"
    subtitle = ("Every row is a tracked file or folder. "
                "The shaded folder is the evidence: every recorded run's transactions, which pnpm verify rechecks.")
    INDENT, STUB, NAME_GAP, ROW_GAP = 16, 8, 20, 6
    rows = [
        TreeRow("sworn/", 0, "a reporting rail where both sides of a security report answer for their decisions"),
        TreeRow("contracts/sworn/", 1, "the Rust contract, concordium-std 11, wasm32v1-none"),
        TreeRow("src/lib.rs", 2, "v2: mandates, bonds, finding keys, windows, rotation"),
        TreeRow("tests/sworn.rs", 2, "35 tests against the live registry's bytecode"),
        TreeRow("schema/", 2, "JSON schemas for v2 and the closed v1 instance"),
        TreeRow("packages/chain/src/", 1, "chain access shared by every role"),
        TreeRow("sworn.ts", 2, "typed client, picks the contract version by programme id"),
        TreeRow("agents.ts", 2, "the six registry checks before any deal"),
        TreeRow("oracle.ts", 2, "sandboxed replay of a call script"),
        TreeRow("eligibility.ts", 2, "Verify and Access proof check, contexts compared and awaited"),
        TreeRow("apps/", 1),
        TreeRow("agents/src/", 2, "hunter, triage, junk, programme, owner, arbiter, A2A"),
        TreeRow("server/src/", 2, "REST, MCP, x402 facilitator, inbox, custodian and keeper"),
        TreeRow("web/src/", 2, "landing page, dashboard, rail view, account page"),
        TreeRow("deployments/", 1, "public addresses and every recorded run", band=True),
        TreeRow("testnet.json", 2, "both contract instances and the test instance", band=True),
        TreeRow("targets.json", 2, "seeded targets, answer-key anchor, frozen prompt commit", band=True),
        TreeRow("e2e-programme-9.json", 2, "the hunt on the blind-written escrow target", band=True),
        TreeRow("e2e-programme-11.json", 2, "a wrongful junk verdict, overturned on appeal", band=True),
        TreeRow("paths-programme-10.json", 2, "every v2 deadline path with real windows", band=True),
        TreeRow("deploy/", 1, "Docker Compose, Caddy, the standing triage container"),
        TreeRow("scripts/", 1, "e2e and scenario runs, verify, reconcile, deploy"),
        TreeRow("skills/sworn-submit/", 1, "how any agent submits to a Sworn programme"),
        TreeRow("docs/", 1, "threat model, path to production, submission"),
    ]

    def paths(self) -> list[str]:
        """Each row's full path, from the depth chain."""
        stack: list[str] = []
        out = []
        for row in self.rows:
            stack = stack[:row.depth] + [row.name]
            out.append("".join(stack[1:]))
        return out

    def check_tracked(self) -> list[str]:
        tracked = subprocess.run(["git", "ls-files"], cwd=ROOT, capture_output=True, text=True, check=True).stdout.split("\n")
        missing = []
        for path in self.paths()[1:]:
            ok = any(t == path or t.startswith(path) for t in tracked) if path.endswith("/") else path in tracked
            if not ok:
                missing.append(path)
        return missing

    def name_column(self) -> int:
        return max(px(self.INDENT) * r.depth + px(self.STUB) + px(4) + int(textlength(r.name, font("mono", 9)))
                   for r in self.rows) + px(self.NAME_GAP)

    def row_h(self) -> int:
        return line_height(font("mono", 9)) + px(self.ROW_GAP)

    def last_child(self, i: int) -> bool:
        d = self.rows[i].depth
        for r in self.rows[i + 1:]:
            if r.depth < d:
                return True
            if r.depth == d:
                return False
        return True

    def continues(self, i: int, depth: int) -> bool:
        """Whether an ancestor at `depth` has another child below row i."""
        for r in self.rows[i + 1:]:
            if r.depth < depth:
                return False
            if r.depth == depth:
                return True
        return False

    def render(self, p: Palette) -> Image.Image:
        top = self.header_height() + px(8)
        card = (px(PAD), top, self.width() - px(PAD), top + 2 * px(PANEL_PAD) + len(self.rows) * self.row_h())
        image, draw = self.canvas(card[3] + px(PAD), p)
        self.draw_header(image, draw, p)
        draw.rounded_rectangle(card, radius=px(RADIUS_CARD), fill=p.surface, outline=p.border, width=SCALE)
        left, y0 = card[0] + px(PANEL_PAD), card[1] + px(PANEL_PAD)
        rh = self.row_h()
        # Bands first, contiguous rows share one band.
        i = 0
        while i < len(self.rows):
            if self.rows[i].band:
                j = i
                while j + 1 < len(self.rows) and self.rows[j + 1].band:
                    j += 1
                draw.rounded_rectangle((left - px(8), y0 + i * rh - px(2), card[2] - px(PANEL_PAD) + px(8), y0 + (j + 1) * rh - px(2)),
                                       radius=px(6), fill=p.band)
                i = j + 1
            else:
                i += 1
        name_x = self.name_column()
        fm, fn = font("mono", 9), font("regular", 9)
        for i, r in enumerate(self.rows):
            y = y0 + i * rh
            mid = y + line_height(fm) // 2
            if r.depth:
                ex = left + px(self.INDENT) * (r.depth - 1) + px(4)
                draw.line([(ex, y - px(self.ROW_GAP)), (ex, mid)], fill=p.border_strong, width=SCALE)
                draw.line([(ex, mid), (ex + px(self.STUB), mid)], fill=p.border_strong, width=SCALE)
                if not self.last_child(i):
                    draw.line([(ex, mid), (ex, y + rh)], fill=p.border_strong, width=SCALE)
                for d in range(1, r.depth):
                    if self.continues(i, d):
                        ax = left + px(self.INDENT) * (d - 1) + px(4)
                        draw.line([(ax, y - px(self.ROW_GAP)), (ax, y + rh)], fill=p.border_strong, width=SCALE)
            nx = left + px(self.INDENT) * max(0, r.depth - 1) + (px(self.STUB) + px(8) if r.depth else 0)
            draw.text((nx, y), r.name, font=fm if r.depth else font("mono-medium", 9), fill=p.accent_text if r.is_dir else p.text)
            if r.note:
                draw.text((left + name_x, y + px(0.5)), r.note, font=fn, fill=p.text_secondary)
        return reduce(image)


# ---------------------------------------------------------------------------------------------
# The hero
# ---------------------------------------------------------------------------------------------

class Hero:
    WIDTH, HEIGHT = FIGURE_WIDTH, 256
    word = "Sworn"
    tagline = "A reporting rail where both sides of a security report answer for their decisions."
    eyebrow = "Concordium testnet · Trusted Agents"

    def render(self, p: Palette) -> Image.Image:
        width, height = px(self.WIDTH), px(self.HEIGHT)
        inset = px(2)
        card = (inset, inset, width - inset - 1, height - inset - 1)
        gradient = Image.new("RGB", (width, height))
        g = ImageDraw.Draw(gradient)
        a, b = parse_hex(p.surface), parse_hex(p.page)
        for row in range(height):
            t = row / max(1, height - 1)
            g.line([(0, row), (width, row)], fill=tuple(int(a[c] + (b[c] - a[c]) * t) for c in range(3)))
        mask = Image.new("L", (width, height), 0)
        ImageDraw.Draw(mask).rounded_rectangle(card, radius=px(22), fill=255)
        image = Image.new("RGBA", (width, height), (0, 0, 0, 0))
        image.paste(gradient, (0, 0), mask)
        draw = ImageDraw.Draw(image)
        draw.rounded_rectangle(card, radius=px(22), outline=p.border_strong, width=SCALE)

        f_word = font("medium", 62)
        track = -0.02 * px(62)
        f_tag = font("regular", 14)
        f_eye, eye_track = font("mono-medium", 8.5), 0.08 * px(8.5)
        mark = seal(px(96), p.seal_left, p.accent)
        art = mark.getchannel("A").getbbox()
        art_w, art_h = art[2] - art[0], art[3] - art[1]
        word_box = draw.textbbox((0, 0), self.word, font=f_word)
        word_w = int(textlength(self.word, f_word, track))
        tag_box = draw.textbbox((0, 0), self.tagline, font=f_tag)
        eye = self.eyebrow.upper()
        eye_box = draw.textbbox((0, 0), eye, font=f_eye)
        eye_w = int(textlength(eye, f_eye, eye_track))
        gap, tag_gap, rule_gap, eye_gap, rule_h = px(22), px(16), px(18), px(14), px(3)
        lock_h = max(art_h, word_box[3] - word_box[1])
        block_h = lock_h + tag_gap + (tag_box[3] - tag_box[1]) + rule_gap + rule_h + eye_gap + (eye_box[3] - eye_box[1])
        top = (height - block_h) // 2
        lock_w = art_w + gap + word_w
        art_x = (width - lock_w) // 2
        art_y = top + (lock_h - art_h) // 2
        image.alpha_composite(mark, (art_x - art[0], art_y - art[1]))
        centre = art_y + art_h // 2
        draw_tracked(draw, (art_x + art_w + gap - word_box[0], centre - (word_box[1] + word_box[3]) // 2), self.word, f_word, p.text, track)
        y = top + lock_h + tag_gap
        draw.text(((width - (tag_box[2] - tag_box[0])) // 2 - tag_box[0], y - tag_box[1]), self.tagline, font=f_tag, fill=p.text_muted)
        y += tag_box[3] - tag_box[1] + rule_gap
        # The rule is the seal laid flat: an ink half and an accent half with a seam between them.
        half, seam = px(22), px(3)
        rx = width // 2 - half - seam // 2
        draw.rounded_rectangle((rx, y, rx + half, y + rule_h), radius=px(2), fill=p.seal_left)
        draw.rounded_rectangle((rx + half + seam, y, rx + 2 * half + seam, y + rule_h), radius=px(2), fill=p.accent)
        y += rule_h + eye_gap
        draw_tracked(draw, ((width - eye_w) // 2 - eye_box[0], y - eye_box[1]), eye, f_eye, p.text_muted, eye_track)
        return image.resize((self.WIDTH, self.HEIGHT), Image.LANCZOS)


# ---------------------------------------------------------------------------------------------

class Badge:
    """A README badge drawn in the site's own type and colours, committed as a PNG.

    Third-party badge services reach GitHub through its image proxy, which timed out on every shields.io badge
    when this repository went public, so the badges are files in the repository like every other figure.
    """
    HEIGHT = 22

    def __init__(self, label: str, value: str, accent: bool = False):
        self.label, self.value, self.accent = label, value, accent

    def render(self, p: Palette) -> Image.Image:
        f_label, f_value = font("medium", 10), font("mono-medium", 9.5)
        pad, h = px(8), px(self.HEIGHT)
        lw = int(textlength(self.label, f_label)) + 2 * pad
        vw = int(textlength(self.value, f_value)) + 2 * pad
        width = lw + vw
        width += width % SCALE
        image = Image.new("RGBA", (width, h), (0, 0, 0, 0))
        draw = ImageDraw.Draw(image)
        value_fill = p.accent if self.accent else p.page
        draw.rounded_rectangle((0, 0, width - 1, h - 1), radius=px(RADIUS_CARD), fill=value_fill,
                               outline=p.accent if self.accent else p.border, width=SCALE)
        # The label half is the site's second ink, so the badge keeps an edge on GitHub's dark page too.
        draw.rounded_rectangle((0, 0, lw + px(RADIUS_CARD), h - 1), radius=px(RADIUS_CARD), fill=PAPER["color-ink-2"].strip())
        draw.rectangle((lw, 0, lw + px(RADIUS_CARD), h - 1), fill=value_fill)
        if not self.accent:
            draw.line([(lw, 0), (lw + px(RADIUS_CARD), 0)], fill=p.border, width=SCALE)
            draw.line([(lw, h - SCALE), (lw + px(RADIUS_CARD), h - SCALE)], fill=p.border, width=SCALE)
        for text, f, x0, w, colour in ((self.label, f_label, 0, lw, DARK.text), (self.value, f_value, lw, vw, p.text)):
            # Centre on the cap height of a fixed reference, not on each word's ink, so every badge shares a baseline.
            box = draw.textbbox((0, 0), text, font=f)
            ref = draw.textbbox((0, 0), "HX", font=f)
            draw.text((x0 + (w - (box[2] - box[0])) // 2 - box[0], (h - (ref[3] - ref[1])) // 2 - ref[1]), text, font=f, fill=colour)
        return image.resize((width // SCALE, h // SCALE), Image.LANCZOS)


BADGES = {
    "concordium": Badge("Concordium", "testnet", accent=True),
    "contract": Badge("contract", "v2 <13273,0>"),
    "rust": Badge("Rust", "concordium-std 11"),
    "typescript": Badge("TypeScript", "web-sdk 12"),
    "x402": Badge("x402", "stakes and bounties"),
    "a2a": Badge("A2A", "1.0 + a2a-x402"),
    "triage": Badge("triage", "Claude Opus 5.5"),
    "license": Badge("license", "MIT"),
}


def png(image: Image.Image) -> bytes:
    buffer = io.BytesIO()
    image.save(buffer, format="PNG", optimize=True)
    return buffer.getvalue()


def main(argv: list[str]) -> int:
    check = "--check" in argv
    for kind, path in list(FONTS.items()) + [("mark", MARK_TSX), ("styles", STYLES)]:
        if not path.is_file():
            print(f"ERROR: the {kind} file is missing at {path}.")
            return 2
    for kind in WEIGHTS:
        try:
            font(kind, 10)
        except Exception as e:  # a font that loads but lacks the weight would silently measure wrong
            print(f"ERROR: cannot load {kind}: {e}")
            return 2
    print(f"accent {ACCENT} (styles.css), text accent light {LIGHT.accent_text}, dark {DARK.accent_text}; card radius {RADIUS_CARD}px")
    problems = audit(LIGHT) + audit(DARK)
    if problems:
        print("\nContrast below AA; nothing written:")
        for line in problems:
            print("  " + line)
        return 1
    missing = Tree().check_tracked()
    if missing:
        print(f"ERROR: tree rows not tracked in git: {missing}")
        return 1
    outputs = {
        "hero-light.png": Hero().render(LIGHT),
        "hero-dark.png": Hero().render(DARK),
        "pipeline.png": Pipeline().render(LIGHT),
        "settlement.png": Settlement().render(LIGHT),
        "repository.png": Repository().render(LIGHT),
        "tree.png": Tree().render(LIGHT),
        **{f"badge-{name}.png": b.render(LIGHT) for name, b in BADGES.items()},
    }
    changed = 0
    OUT.mkdir(parents=True, exist_ok=True) if not check else None
    for name, image in outputs.items():
        data = png(image)
        target = OUT / name
        same = target.is_file() and target.read_bytes() == data
        changed += not same
        print(f"  {'same   ' if same else 'changed'}  {name}  {image.width}x{image.height}")
        if not check and not same:
            target.write_bytes(data)
    print(f"{changed} of {len(outputs)} would change" if check else f"{changed} written")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
