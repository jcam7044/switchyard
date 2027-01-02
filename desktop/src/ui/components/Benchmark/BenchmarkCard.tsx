// SPDX-FileCopyrightText: Copyright (c) 2026 Jason Cameron
// SPDX-License-Identifier: Apache-2.0

import type { Ref } from 'react'
import type { BenchmarkResult } from '@/shared/types/benchmark'
import {
    CARD_FILL,
    CARD_HEIGHT,
    CARD_INK,
    CARD_WIDTH,
    CardBackdrop,
    CardBrand
} from '@/ui/components/ShareCardArt'
import { CHART_INK } from '@/ui/constants/chart'
import { followUpLabels, peakLoad } from '@/ui/utils/benchmark-results'
import { formatFirstToken, formatSpeed } from '@/ui/utils/model-health'
import { shorten } from '@/ui/utils/shorten'

const LEFT = 56
const LEFT_WIDTH = 610
const PANEL = { x: 712, y: 48, width: 440, height: 579 } as const
const INSET = 28
const ROW_TOP = 82
const ROWS_HEIGHT = 384
const MAX_ROW_HEIGHT = 92
const TILE_GAP = 10
const MAX_NAME_LENGTH = 46

/** Joins the labels over as many lines as they need, without splitting one. */
function wrapLabels(labels: readonly string[], maxLength: number): string[] {
    const lines: string[] = []
    for (const label of labels) {
        const last = lines.at(-1)
        const joined = last === undefined ? label : `${last} · ${label}`
        if (last !== undefined && joined.length <= maxLength) lines[lines.length - 1] = joined
        else lines.push(shorten(label, maxLength))
    }
    return lines
}

/** A short fact in a rounded outline. Its width follows from the text, as an SVG cannot measure it. */
function Pill({
    x,
    y,
    text,
    highlight
}: {
    x: number
    y: number
    text: string
    highlight?: boolean
}) {
    return (
        <g transform={`translate(${x} ${y})`}>
            <rect
                width={pillWidth(text)}
                height={38}
                rx={19}
                fill={highlight ? '#76b90033' : CARD_INK.panel}
                stroke={highlight ? CARD_INK.brand : CARD_INK.panelEdge}
            />
            <text x={pillWidth(text) / 2} y={25} fontSize={17} textAnchor="middle">
                {text}
            </text>
        </g>
    )
}

function pillWidth(text: string): number {
    return text.length * 8.8 + 36
}

function loadLabel(requests: number): string {
    return requests === 1 ? '1 request' : `${requests} at once`
}

/** The image people post. */
export function BenchmarkCard({
    result,
    change,
    ref
}: {
    result: BenchmarkResult
    change: string | null
    ref: Ref<SVGSVGElement>
}) {
    const { loads, estimated, promptSpeed } = result
    const peak = peakLoad(result)
    const highest = Math.max(...loads.map(load => load.combined ?? 0), 1)
    const name = shorten(result.model, MAX_NAME_LENGTH)
    const changeText = change === 'No change' ? 'same as last run' : `${change} since last run`
    // The change is in single-request speed, which may not be the headline.
    const changeLabel = peak?.requests === 1 ? changeText : `1 request: ${changeText}`
    const firstToken = `${formatFirstToken(result.firstTokenMs)} to first token`
    const date = new Date(result.completedAt).toLocaleDateString(undefined, { dateStyle: 'medium' })
    const rowHeight = Math.min(MAX_ROW_HEIGHT, ROWS_HEIGHT / loads.length)
    // Rows get smaller when there are more than usual.
    const rowScale = rowHeight / MAX_ROW_HEIGHT
    const barHeight = 12 * rowScale
    const followUp = followUpLabels(result)
    const tiles = [
        {
            label: 'Prompt reading',
            value: promptSpeed === null ? '–' : Math.round(promptSpeed).toLocaleString(),
            detail: 'Long prompt, tok/s'
        },
        ...(followUp
            ? [{ label: 'Follow-up', value: followUp.time, detail: followUp.comparison }]
            : [])
    ]
    const tileWidth = (PANEL.width - 28 - TILE_GAP * (tiles.length - 1)) / tiles.length
    const barWidth = PANEL.width - INSET * 2

    return (
        <svg
            ref={ref}
            viewBox={`0 0 ${CARD_WIDTH} ${CARD_HEIGHT}`}
            className="w-full h-auto"
            role="img"
            aria-label="Preview of the image to share"
            fontFamily="system-ui, sans-serif"
            fill={CHART_INK.primary}
        >
            <CardBackdrop />

            <text
                x={LEFT}
                y={92}
                fontSize={Math.min(42, LEFT_WIDTH / (name.length * 0.58))}
                fontWeight={700}
            >
                {name}
            </text>
            {wrapLabels(result.hardware, 64)
                .slice(0, 3)
                .map((line, index) => (
                    <text
                        key={line}
                        x={LEFT}
                        y={130 + index * 26}
                        fontSize={19}
                        fill={CHART_INK.secondary}
                    >
                        {line}
                    </text>
                ))}

            <text
                x={LEFT}
                y={284}
                fontSize={17}
                fontWeight={700}
                letterSpacing={2}
                fill={CARD_INK.highlight}
            >
                {peak ? `TOP SPEED · ${loadLabel(peak.requests).toUpperCase()}` : 'TOP SPEED'}
            </text>
            <text x={LEFT - 8} y={432} fontSize={176} fontWeight={800} fill={CARD_FILL.number}>
                {peak ? formatSpeed(peak.combined, estimated) : '–'}
                <tspan fontSize={46} fontWeight={700} dx={16} fill={CHART_INK.primary}>
                    tok/s
                </tspan>
            </text>
            <Pill x={LEFT} y={470} text={firstToken} />
            {change !== null && (
                <Pill
                    x={LEFT + pillWidth(firstToken) + 12}
                    y={470}
                    text={changeLabel}
                    highlight={change.startsWith('+')}
                />
            )}

            <CardBrand x={LEFT} y={583} />
            <text
                x={LEFT + LEFT_WIDTH}
                y={603}
                fontSize={14}
                textAnchor="end"
                fill={CHART_INK.secondary}
            >
                {date}
            </text>
            <text
                x={LEFT + LEFT_WIDTH}
                y={623}
                fontSize={14}
                textAnchor="end"
                fill={CHART_INK.secondary}
            >
                {`Benchmark v${result.version} · ${result.answerTokens}-token answers`}
            </text>

            <g transform={`translate(${PANEL.x} ${PANEL.y})`}>
                <rect
                    width={PANEL.width}
                    height={PANEL.height}
                    rx={24}
                    fill={CARD_INK.solidPanel}
                    stroke={CARD_INK.panelEdge}
                />
                <text x={INSET} y={48} fontSize={17} fontWeight={600} fill={CHART_INK.secondary}>
                    Combined speed
                </text>
                <text
                    x={PANEL.width - INSET}
                    y={48}
                    fontSize={17}
                    textAnchor="end"
                    fill={CHART_INK.secondary}
                >
                    tok/s
                </text>
                {loads.map((load, index) => {
                    const best = load.requests === peak?.requests
                    return (
                        <g
                            key={load.requests}
                            transform={`translate(${INSET} ${ROW_TOP + index * rowHeight})`}
                        >
                            <text
                                y={36 * rowScale}
                                fontSize={Math.max(18, 21 * rowScale)}
                                fontWeight={best ? 700 : 400}
                            >
                                {loadLabel(load.requests)}
                                {load.failures > 0 && ` (${load.failures} failed)`}
                            </text>
                            <text
                                x={barWidth}
                                y={38 * rowScale}
                                fontSize={34 * rowScale}
                                fontWeight={800}
                                textAnchor="end"
                                fill={best ? CARD_INK.highlight : CHART_INK.primary}
                            >
                                {load.combined === null
                                    ? '–'
                                    : formatSpeed(load.combined, estimated)}
                            </text>
                            <rect
                                y={52 * rowScale}
                                width={barWidth}
                                height={barHeight}
                                rx={barHeight / 2}
                                fill={CARD_INK.track}
                            />
                            {load.combined !== null && (
                                <rect
                                    y={52 * rowScale}
                                    width={Math.max(
                                        barHeight,
                                        (load.combined / highest) * barWidth
                                    )}
                                    height={barHeight}
                                    rx={barHeight / 2}
                                    fill={best ? CARD_FILL.bar : '#58822a'}
                                />
                            )}
                        </g>
                    )
                })}
                {tiles.map((tile, index) => (
                    <g
                        key={tile.label}
                        transform={`translate(${14 + index * (tileWidth + TILE_GAP)} ${PANEL.height - 104})`}
                    >
                        <rect width={tileWidth} height={90} rx={16} fill={CARD_INK.panel} />
                        <text x={14} y={25} fontSize={15} fill={CHART_INK.secondary}>
                            {tile.label}
                        </text>
                        <text x={14} y={56} fontSize={28} fontWeight={800}>
                            {tile.value}
                        </text>
                        <text x={14} y={77} fontSize={13} fill={CHART_INK.secondary}>
                            {tile.detail}
                        </text>
                    </g>
                ))}
            </g>
        </svg>
    )
}
