// SPDX-FileCopyrightText: Copyright (c) 2026 Jason Cameron
// SPDX-License-Identifier: Apache-2.0

import type { BenchmarkLoad } from '@/shared/types/benchmark'
import { CHART_INK, nodeColor } from '@/ui/constants/chart'
import { formatSpeed } from '@/ui/utils/model-health'

const LABEL_HEIGHT = 30
const FAILURE_HEIGHT = 18
const VALUE_HEIGHT = 30
const MAX_BAR_WIDTH = 72

/** A bar with a rounded top that stands flat on the axis. */
function barPath(x: number, y: number, width: number, height: number): string {
    const r = Math.min(4, height)
    return `M${x},${y + height}v${-(height - r)}q0,${-r} ${r},${-r}h${width - 2 * r}q${r},0 ${r},${r}v${height - r}z`
}

/** Combined speed at each number of requests at once. Colors are literal, as it is also drawn on the share image. */
export function LoadChartSvg({
    loads,
    estimated,
    x = 0,
    y = 0,
    width,
    height,
    fontSize
}: {
    loads: readonly BenchmarkLoad[]
    estimated: boolean
    x?: number
    y?: number
    width: number
    height: number
    fontSize: number
}) {
    const labelHeight = LABEL_HEIGHT + (loads.some(load => load.failures > 0) ? FAILURE_HEIGHT : 0)
    const baseline = height - labelHeight
    const plotHeight = baseline - VALUE_HEIGHT
    const highest = Math.max(...loads.map(load => load.combined ?? 0), 1)
    const slot = width / loads.length
    const barWidth = Math.min(MAX_BAR_WIDTH, slot * 0.6)
    return (
        <svg
            x={x}
            y={y}
            width={width}
            height={height}
            viewBox={`0 0 ${width} ${height}`}
            role="img"
            aria-label="Combined speed by number of requests at once"
            fontFamily="system-ui, sans-serif"
            fontSize={fontSize}
            textAnchor="middle"
        >
            {loads.map((load, index) => {
                const center = slot * (index + 0.5)
                const barHeight = ((load.combined ?? 0) / highest) * plotHeight
                const speed = load.combined === null ? '–' : formatSpeed(load.combined, estimated)
                return (
                    <g key={load.requests}>
                        <title>
                            {[
                                `${load.requests} at once: ${speed} tok/s combined`,
                                load.perResponse !== null &&
                                    `${formatSpeed(load.perResponse, estimated)} tok/s each`,
                                load.failures > 0 && `${load.failures} failed`
                            ]
                                .filter(Boolean)
                                .join(' · ')}
                        </title>
                        <rect x={slot * index} width={slot} height={height} fill="transparent" />
                        {barHeight > 0 && (
                            <path
                                d={barPath(
                                    center - barWidth / 2,
                                    baseline - barHeight,
                                    barWidth,
                                    barHeight
                                )}
                                fill={nodeColor(0)}
                            />
                        )}
                        <text
                            x={center}
                            y={baseline - barHeight - 8}
                            fill={CHART_INK.primary}
                            fontWeight={600}
                        >
                            {speed}
                        </text>
                        <text x={center} y={baseline + 22} fill={CHART_INK.secondary}>
                            {load.requests}
                        </text>
                        {load.failures > 0 && (
                            <text
                                x={center}
                                y={baseline + 22 + FAILURE_HEIGHT}
                                fill={CHART_INK.secondary}
                            >
                                {load.failures} failed
                            </text>
                        )}
                    </g>
                )
            })}
            <line x2={width} y1={baseline} y2={baseline} stroke={CHART_INK.axis} />
        </svg>
    )
}
