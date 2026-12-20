"""Typeset the rendered sequence and export the film and its six-frame lookbook.

python3 scripts/studio/wardrobe-motion-finish.py <directory> <destination> [K]
Select K for the standalone A-line skirt study.
Requires Pillow, DejaVu Sans and Sans Mono, and FFmpeg with libx264.
"""
from functools import lru_cache
import json
from pathlib import Path
import subprocess
import sys

from PIL import Image, ImageDraw, ImageFont

source, output = map(Path, sys.argv[1:3])
output.mkdir(parents=True, exist_ok=True)
paper, green, ink, muted = '#f2eee8', '#145044', '#1d1b19', '#635c55'
labels = [
    ('WALK', 'Wrap dress'),
    ('TURN', 'Sash and hem'),
    ('WALK', 'Hoodie and jeans'),
    ('DETAIL', 'Drawstrings'),
    ('SIT', 'Weight shift'),
    ('DETAIL', 'Knee folds'),
    ('RISE', 'Return to standing'),
    ('WALK   /   TURN   /   STOP', 'A-line skirt'),
]


@lru_cache
def font(size, style=''):
    return ImageFont.truetype('DejaVuSans' + style + '.ttf', size)


@lru_cache
def caption(index, width=1920):
    phase, title = labels[index]
    tile = Image.new('RGBA', (560, 182))
    pen = ImageDraw.Draw(tile)
    heading = phase if index == 7 else f'{index + 1:02}   /   {phase}'
    pen.text((64, 54), heading, font=font(24, 'Mono'), fill=green, anchor='lt')
    pen.text((61, 95), title, font=font(41, '-Bold'), fill=ink, anchor='lt')
    if width == 1920:
        return tile
    return tile.resize(tuple(round(d * width / 1920) for d in tile.size), Image.Resampling.LANCZOS)


def sequence(keys):
    for key in keys:
        take = json.loads((source / (key + '.json')).read_bytes())
        if take['fps'] != 30 or any(i != shot['frame'] for i, shot in enumerate(take['shots'])):
            raise ValueError(f'Expected a complete 30 fps sequence for {key}')
        for shot in take['shots']:
            yield source / f"{key}{shot['frame']:03d}.png", shot['shot']


def lookbook(frames):
    # Keep the full vertical composition of the film, trimming the extra
    # room at the sides of each still. The times refer to the encoded cut.
    width, height, margin, header, footer = 880, 744, 12, 118, 112
    sheet = Image.new('RGB', (width * 3 + margin * 4, header + 2 * (height + footer) + margin), paper)
    pen = ImageDraw.Draw(sheet)
    pen.text((37, 57), 'WARDROBE    /    IN MOTION', font=font(43, '-Bold'), fill=ink, anchor='lm')
    pen.text((sheet.width - 36, 57), 'WRAP DRESS    +    HOODIE AND JEANS',
             font=font(30, 'Mono'), fill=green, anchor='rm')
    for cell, (shot, moment) in enumerate([(0, .35), (1, .49), (3, .61), (4, .58), (5, .42), (6, .54)]):
        options = [i for i, (_, index) in enumerate(frames) if index == shot]
        i = options[round(moment * (len(options) - 1))]
        with Image.open(frames[i][0]) as frame:
            left = (frame.width - width * frame.height / height) / 2
            tile = frame.resize((width, height), Image.Resampling.LANCZOS,
                                box=(left, 0, frame.width - left, frame.height))
        x = margin + (cell % 3) * (width + margin)
        y = header + (cell // 3) * (height + footer)
        sheet.paste(tile, (x, y))
        y += height + 52
        action, title = labels[shot]
        pen.text((x + 19, y), action, font=font(26, 'Mono'), fill=green, anchor='lm')
        pen.text((x + 157, y), title, font=font(32), fill=ink, anchor='lm')
        pen.text((x + width - 18, y), f'{i / 30:05.2f} s', font=font(26, 'Mono'), fill=muted, anchor='rm')
    sheet.save(output / 'wardrobe-physics-keyframes.png')
    sheet.save(output / 'wardrobe-physics-keyframes.webp', quality=95, method=6)


def film(frames, filename):
    with Image.open(frames[0][0]) as first:
        width, height = first.size
    if width * 9 != height * 16 or height % 2:
        raise ValueError('Expected even, widescreen studio frames')
    args = ['ffmpeg', '-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24',
            '-s', f'{width}x{height}', '-framerate', '30', '-i', '-', '-an', '-filter_threads', '1',
            '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p', '-colorspace', 'bt709',
            '-color_primaries', 'bt709', '-color_trc', 'bt709', '-c:v', 'libx264', '-threads', '1',
            '-preset', 'medium', '-crf', '15', '-movflags', '+faststart',
            str(output / filename)]
    with subprocess.Popen(args, stdin=subprocess.PIPE) as encoder:
        for path, index in frames:
            with Image.open(path) as raw:
                if raw.size != (width, height):
                    raise ValueError(f'Wrong frame size at {path}')
                frame = raw.convert('RGB')
            label = caption(index, width)
            frame.paste(label, (0, 0), label)
            encoder.stdin.write(frame.tobytes())
        encoder.stdin.close()
        if encoder.wait():
            raise RuntimeError('Film encoding failed')


if sys.argv[3:] == ['K']:
    film(list(sequence('K')), 'skirt-motion.mp4')
elif not sys.argv[3:]:
    frames = list(sequence('CBS'))
    lookbook(frames)
    film(frames, 'wardrobe-physics-demo.mp4')
else:
    raise SystemExit('Expected source, destination and optional K for the A-line study')
