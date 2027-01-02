#!/usr/bin/env python3
"""Genera assets/ui/chat/cards-v11 a partir de los PNG aprobados (originales/). Requiere Pillow y numpy.

Uso: python3 tools/visual/chat-cards/derivar.py
No dibuja nada nuevo: cierra los agujeros del recorte dentro del metal, alisa el borde, convierte los
emblemas (blanco sobre negro) en máscara de transparencia y reduce al tamaño que usa el chat.
"""
from pathlib import Path
import numpy as np
from PIL import Image, ImageFilter, ImageOps

AQUI = Path(__file__).resolve().parent
ORIGEN = AQUI / "originales"
DESTINO = AQUI.parents[2] / "assets/ui/chat/cards-v11"

# nombre: (ancho final, radio de cierre en px del original, píxeles que se recortan del borde)
MARCOS = {"marco-retrato": (448, 9, 1), "marco-panel": (512, 9, 1), "marco-total": (360, 17, 1),
          "franja-total": (768, 15, 1), "medallon": (192, 9, 1)}
# dado-d8 queda afuera: dibuja una cara cometa (d10), no un octaedro de caras triangulares.
# Mitad limpia que se refleja sobre la otra, donde el recorte dejó manchas.
REFLEJO = {"marco-retrato": "inferior", "franja-total": "superior", "marco-panel": "superior"}
DADOS = ["d4", "d6", "d10", "d12", "d20"]
EMBLEMAS = ["ataque", "atributo", "critico", "dano", "defensa", "iniciativa", "magia", "pifia"]


def filtro(mascara, tipo, radio):
    for _ in range(radio):
        mascara = mascara.filter(tipo(3))
    return mascara


def solido(alfa, radio, recorte):
    """Máscara sin agujeros ni dientes: cierre morfológico, recorte del borde sucio y alisado."""
    margen = radio + 8  # sin margen, el cierre se pega al borde de la imagen
    m = ImageOps.expand(alfa.point(lambda a: 255 if a > 96 else 0), margen)
    m = filtro(filtro(m, ImageFilter.MaxFilter, radio), ImageFilter.MinFilter, radio + recorte)
    m = ImageOps.crop(m, margen).filter(ImageFilter.GaussianBlur(2.2))
    return m.point(lambda a: max(0, min(255, int((a - 88) * 3.2))))


def rellenar(imagen, visible):
    """Color del metal vecino, oscurecido, debajo de cada agujero."""
    nitido = imagen.convert("RGB")
    nitido = Image.composite(nitido, Image.new("RGB", nitido.size), visible)
    fondo = np.zeros((*reversed(nitido.size), 3), np.float32)
    for radio in (30, 12, 5):  # de lo lejano a lo cercano: manda el metal más próximo
        color = np.asarray(nitido.filter(ImageFilter.GaussianBlur(radio)), np.float32)
        peso = np.asarray(visible.filter(ImageFilter.GaussianBlur(radio)), np.float32)[..., None] / 255
        cerca = np.clip(peso * 6, 0, 1)
        fondo = fondo * (1 - cerca) + color / np.maximum(peso, .02) * cerca
    p = np.asarray(visible, np.float32)[..., None] / 255
    rgb = np.asarray(imagen.convert("RGB"), np.float32)
    return Image.fromarray(np.clip(rgb * p + fondo * .72 * (1 - p), 0, 255).astype(np.uint8))


def reducir(imagen, ancho):
    """Reduce con alfa premultiplicado para no arrastrar color de los píxeles transparentes."""
    return imagen.convert("RGBa").resize((ancho, round(imagen.height * ancho / imagen.width)), Image.LANCZOS).convert("RGBA")


def sin_sombra_gris(imagen):
    """El recorte dejó una sombra gris fuera del metal dorado: se descarta lo que no tiene color de metal."""
    a = np.asarray(imagen).copy()
    c = a[..., :3].astype(int)
    a[..., 3][(c.max(2) - c.min(2) < c.max(2) * .34) & (c.max(2) < 190)] = 0
    return Image.fromarray(a)


def reflejar(imagen, mitad):
    alto = imagen.height // 2
    espejo = ImageOps.flip(imagen)
    zona = (0, 0, imagen.width, alto) if mitad == "inferior" else (0, alto, imagen.width, imagen.height)
    imagen.paste(espejo.crop(zona), zona)
    return imagen


def guardar(imagen, nombre, **opciones):
    imagen.save(DESTINO / f"{nombre}.webp", method=6, **opciones)


def main():
    DESTINO.mkdir(parents=True, exist_ok=True)
    for nombre, (ancho, radio, recorte) in MARCOS.items():
        original = sin_sombra_gris(Image.open(ORIGEN / f"{nombre}.png").convert("RGBA"))
        if nombre in REFLEJO:
            original = reflejar(original, REFLEJO[nombre])
        if nombre == "medallon":
            original.paste((0, 0, 0, 0), (0, 0, original.width, 80))  # mancha suelta sobre el aro
        alfa = original.getchannel("A")
        final = rellenar(original, alfa)
        final.putalpha(solido(alfa, radio, recorte))
        guardar(reducir(final, ancho), nombre, quality=88, alpha_quality=95)
    for cara in DADOS:
        original = Image.open(ORIGEN / f"dado-{cara}.png").convert("RGBA")
        alfa = original.getchannel("A")
        final = rellenar(original, alfa)
        final.putalpha(solido(alfa, 6, 7))
        guardar(reducir(final, 192), f"dado-{cara}", quality=88, alpha_quality=95)
    for emblema in EMBLEMAS:
        luz = Image.open(ORIGEN / f"emblema-{emblema}.png").convert("L")
        # Sin el marco residual del recorte ni el halo: sólo el trazo.
        luz.paste(0, (0, 0, 1024, 12)); luz.paste(0, (0, 1012, 1024, 1024)); luz.paste(0, (0, 0, 12, 1024)); luz.paste(0, (990, 0, 1024, 1024))
        mascara = luz.point(lambda v: max(0, min(255, int((v - 96) * 1.9))))
        caja = mascara.getbbox()
        lado = max(caja[2] - caja[0], caja[3] - caja[1]) + 24
        cx, cy = (caja[0] + caja[2]) // 2, (caja[1] + caja[3]) // 2
        cuadro = (cx - lado // 2, cy - lado // 2, cx - lado // 2 + lado, cy - lado // 2 + lado)
        final = Image.new("RGBA", (lado, lado), (255, 255, 255, 0))
        final.putalpha(mascara.crop(cuadro))
        guardar(reducir(final, 160), f"emblema-{emblema}", lossless=True)
    marmol = Image.open(ORIGEN / "fondo-marmol.png").convert("RGB").resize((768, 768), Image.LANCZOS)
    guardar(marmol, "fondo-marmol", quality=72)


if __name__ == "__main__":
    main()
