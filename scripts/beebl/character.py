# bee•bl: the BBL training buddy, a buttermilk biscuit with a face. Drawn in code (no image files).
from PIL import Image, ImageDraw, ImageFilter

S = 4  # draw big, shrink for smooth edges

def biscuit(size=360, mouth=0.0, blink=False, look=0.0):
    W = H = 100 * S
    im = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    def r(x0, y0, x1, y1, rad, fill, outline=None, w=0):
        d.rounded_rectangle([x0*S, y0*S, x1*S, y1*S], radius=rad*S, fill=fill, outline=outline, width=w*S)
    # soft shadow
    sh = Image.new("RGBA", (W, H), (0, 0, 0, 0)); ImageDraw.Draw(sh).ellipse([16*S, 88*S, 84*S, 97*S], fill=(0, 0, 0, 90))
    im.alpha_composite(sh.filter(ImageFilter.GaussianBlur(3*S)))
    # body: flaky sides
    r(12, 34, 88, 92, 16, (240, 214, 160, 255), (120, 74, 30, 255), 2)
    for y in (50, 63, 76):  # layers
        d.arc([16*S, (y-6)*S, 84*S, (y+6)*S], 15, 165, fill=(206, 160, 96, 255), width=int(1.6*S))
    # golden top dome
    d.ellipse([8*S, 14*S, 92*S, 50*S], fill=(214, 140, 52, 255), outline=(120, 74, 30, 255), width=2*S)
    d.ellipse([20*S, 18*S, 64*S, 30*S], fill=(236, 172, 84, 255))  # shine
    # butter pat
    d.polygon([(54*S, 16*S), (72*S, 13*S), (76*S, 22*S), (58*S, 25*S)], fill=(255, 226, 120, 255), outline=(170, 120, 40, 255))
    d.line([(58*S, 25*S), (59*S, 28*S)], fill=(255, 226, 120, 255), width=2*S)  # drip
    # face
    ex = look * 2
    for cx in (37, 63):
        if blink:
            d.arc([(cx-7)*S, 52*S, (cx+7)*S, 62*S], 200, 340, fill=(60, 36, 16, 255), width=int(2.2*S))
        else:
            d.ellipse([(cx-7)*S, 49*S, (cx+7)*S, 65*S], fill=(255, 255, 255, 255), outline=(60, 36, 16, 255), width=int(1.4*S))
            d.ellipse([(cx-4+ex)*S, 53*S, (cx+4+ex)*S, 63*S], fill=(45, 28, 14, 255))
            d.ellipse([(cx-2+ex)*S, 54*S, (cx+1+ex)*S, 57*S], fill=(255, 255, 255, 255))
    for cx in (25, 75):
        d.ellipse([(cx-6)*S, 64*S, (cx+6)*S, 70*S], fill=(240, 160, 128, 255))
    m = max(0.0, min(1.0, mouth))
    if m < 0.08:
        d.arc([41*S, 64*S, 59*S, 76*S], 20, 160, fill=(60, 36, 16, 255), width=int(2.2*S))
    else:
        h = 3 + 10 * m
        d.chord([42*S, (68-h)*S, 58*S, (68+h)*S], 0, 180, fill=(110, 40, 30, 255), outline=(60, 36, 16, 255), width=int(1.4*S))
        if m > 0.4:
            d.chord([46*S, (68+h*0.35)*S, 54*S, (68+h*1.05)*S], 180, 360, fill=(232, 110, 110, 255))  # tongue
    return im.resize((size, size), Image.LANCZOS)

if __name__ == "__main__":
    row = Image.new("RGBA", (360*3, 360), (24, 21, 18, 255))
    for i, (m, b) in enumerate(((0, False), (0.9, False), (0.4, True))):
        row.alpha_composite(biscuit(360, m, b), (i*360, 0))
    row.convert("RGB").save("/tmp/kt/beebl.png")
