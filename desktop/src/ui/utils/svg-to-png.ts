// SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

/** Draws an SVG element as a PNG and returns it as a data URL. */
export async function svgToPngDataUrl(svg: SVGSVGElement, scale: number): Promise<string> {
    const { width, height } = svg.viewBox.baseVal
    const source = new XMLSerializer().serializeToString(svg)
    const image = new Image(width * scale, height * scale)
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(source)}`
    await image.decode()

    const canvas = document.createElement('canvas')
    canvas.width = width * scale
    canvas.height = height * scale
    const context = canvas.getContext('2d')
    if (!context) throw new Error('This window cannot draw images')
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    return canvas.toDataURL('image/png')
}
