// SPDX-FileCopyrightText: Copyright (c) 2026 Jason Cameron
// SPDX-License-Identifier: Apache-2.0

import type { Ref } from 'react'
import { APP_DISPLAY_NAME } from '@/shared/constants/app'
import { BENCHMARK_OUTPUT_TOKENS, type BenchmarkResult } from '@/shared/types/benchmark'
import { CHART_INK } from '@/ui/constants/chart'
import { benchmarkStats } from '@/ui/utils/benchmark-results'
import { LoadChartSvg } from './LoadChartSvg'

// The shape social sites show without cropping.
const WIDTH = 1200
const HEIGHT = 675
const EDGE = 48
const GAP = 16

function shorten(text: string, length: number): string {
    return text.length > length ? `${text.slice(0, length - 1)}…` : text
}

/** The image people post. Its colors and sizes are attributes, as it is drawn away from the page's styles. */
export function BenchmarkCard({
    result,
    change,
    ref
}: {
    result: BenchmarkResult
    change: string | null
    ref: Ref<SVGSVGElement>
}) {
    const stats = benchmarkStats(result, change)
    const tileWidth = (WIDTH - EDGE * 2 - GAP * (stats.length - 1)) / stats.length
    const date = new Date(result.completedAt).toLocaleDateString(undefined, { dateStyle: 'medium' })
    return (
        <svg
            ref={ref}
            viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
            className="w-full h-auto"
            role="img"
            aria-label="Preview of the image to share"
            fontFamily="system-ui, sans-serif"
            fill={CHART_INK.primary}
        >
            <rect width={WIDTH} height={HEIGHT} fill={CHART_INK.page} />
            <text x={EDGE} y={72} fontSize={32} fontWeight={700}>
                {shorten(result.model, 48)}
            </text>
            <text x={EDGE} y={104} fontSize={18} fill={CHART_INK.secondary}>
                {shorten(result.hardware.join(' · '), 105)}
            </text>
            <text x={WIDTH - EDGE} y={72} fontSize={22} fontWeight={600} textAnchor="end">
                {APP_DISPLAY_NAME}
            </text>

            {stats.map((stat, index) => (
                <g
                    key={stat.label}
                    transform={`translate(${EDGE + index * (tileWidth + GAP)} 132)`}
                >
                    <rect width={tileWidth} height={132} rx={8} fill={CHART_INK.surface} />
                    <text x={18} y={34} fontSize={16} fill={CHART_INK.secondary}>
                        {stat.label}
                    </text>
                    <text x={18} y={82} fontSize={42} fontWeight={700}>
                        {stat.value}
                        {stat.unit && (
                            <tspan fontSize={20} fontWeight={400} dx={6}>
                                {stat.unit}
                            </tspan>
                        )}
                    </text>
                    <text x={18} y={113} fontSize={15} fill={CHART_INK.secondary}>
                        {stat.detail}
                    </text>
                </g>
            ))}

            <rect
                x={EDGE}
                y={284}
                width={WIDTH - EDGE * 2}
                height={332}
                rx={8}
                fill={CHART_INK.surface}
            />
            <text x={EDGE + 18} y={316} fontSize={17} fontWeight={600}>
                Combined speed (tok/s) by requests at once
            </text>
            <LoadChartSvg
                loads={result.loads}
                estimated={result.estimated}
                x={EDGE + 18}
                y={334}
                width={WIDTH - EDGE * 2 - 36}
                height={270}
                fontSize={18}
            />

            <text x={EDGE} y={650} fontSize={14} fill={CHART_INK.secondary}>
                {`${APP_DISPLAY_NAME} benchmark v${result.version} · ${BENCHMARK_OUTPUT_TOKENS}-token answers · ${date}`}
            </text>
        </svg>
    )
}
