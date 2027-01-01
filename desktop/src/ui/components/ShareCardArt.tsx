// SPDX-FileCopyrightText: Copyright (c) 2026 Jason Cameron
// SPDX-License-Identifier: Apache-2.0

import { APP_DISPLAY_NAME } from '@/shared/constants/app'
import { REPOSITORY_URL } from '@/shared/constants/release'
import { CHART_INK } from '@/ui/constants/chart'

/**
 * The look the share images have in common. Everything is drawn with attributes,
 * because the images are made away from the page's styles.
 */

// The shape social sites show without cropping.
export const CARD_WIDTH = 1200
export const CARD_HEIGHT = 675

export const CARD_INK = {
    brand: '#76b900',
    highlight: '#9be815',
    panel: '#ffffff0d',
    /** Hides the rails behind numbers and charts. */
    solidPanel: '#141712e6',
    panelEdge: '#ffffff24',
    track: '#ffffff1a'
} as const

/** Fills defined by `CardBackdrop`, for use anywhere on the same image. */
export const CARD_FILL = {
    /** For large numbers: white down to the brand green. */
    number: 'url(#card-number)',
    /** For the bar that stands out. */
    bar: 'url(#card-bar)'
} as const

const LOGO_COLOR = '#f5a623'
const RAIL_COUNT = 13

/** Rails that run together at the lower left and fan out to the right, as in a yard. */
function railPath(index: number): string {
    const spread = index - (RAIL_COUNT - 1) / 2
    const start = 560 + spread * 5
    const end = 300 + spread * 62
    return `M-20,${start}C420,${start} 620,${end} ${CARD_WIDTH + 20},${end}`
}

/** The dark background with its glow. Draw it first. */
export function CardBackdrop() {
    return (
        <>
            <defs>
                <linearGradient id="card-number" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0.25" stopColor="#ffffff" />
                    <stop offset="1" stopColor="#8fdc0a" />
                </linearGradient>
                <linearGradient id="card-bar" x1="0" y1="0" x2="1" y2="0">
                    <stop offset="0" stopColor="#4d7a00" />
                    <stop offset="1" stopColor={CARD_INK.highlight} />
                </linearGradient>
                <linearGradient id="card-rail" x1="0" y1="0" x2="1" y2="0">
                    <stop offset="0" stopColor={CARD_INK.brand} stopOpacity="0" />
                    <stop offset="1" stopColor={CARD_INK.brand} stopOpacity="0.5" />
                </linearGradient>
                <radialGradient id="card-glow">
                    <stop offset="0" stopColor={CARD_INK.brand} stopOpacity="0.38" />
                    <stop offset="1" stopColor={CARD_INK.brand} stopOpacity="0" />
                </radialGradient>
            </defs>
            <rect width={CARD_WIDTH} height={CARD_HEIGHT} fill={CHART_INK.page} />
            <ellipse cx={1120} cy={90} rx={620} ry={420} fill="url(#card-glow)" />
            <ellipse cx={420} cy={700} rx={560} ry={260} fill="url(#card-glow)" fillOpacity={0.6} />
            {Array.from({ length: RAIL_COUNT }, (_, index) => (
                <path
                    key={index}
                    d={railPath(index)}
                    fill="none"
                    stroke="url(#card-rail)"
                    strokeWidth={1.25}
                />
            ))}
        </>
    )
}

/** The app's icon, name and address. `y` is the top of the icon. */
export function CardBrand({ x, y }: { x: number; y: number }) {
    return (
        <g transform={`translate(${x} ${y})`}>
            <rect width={44} height={44} rx={10} fill="#1f262d" />
            <g fill="none" stroke={LOGO_COLOR} strokeWidth={3.2}>
                <path d="M22,11V36M13,11C13,20 22,19 22,27M31,11C31,20 22,19 22,27" />
            </g>
            <g fill={LOGO_COLOR}>
                <circle cx={13} cy={11} r={4.2} />
                <circle cx={22} cy={11} r={4.2} />
                <circle cx={31} cy={11} r={4.2} />
                <circle cx={22} cy={37} r={2.8} />
            </g>
            <text x={58} y={20} fontSize={22} fontWeight={700} fill={CHART_INK.primary}>
                {APP_DISPLAY_NAME}
            </text>
            <text x={58} y={40} fontSize={15} fill={CHART_INK.secondary}>
                {REPOSITORY_URL.replace('https://', '')}
            </text>
        </g>
    )
}
