// SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

import type { Ref } from 'react'
import {
    CARD_FILL,
    CARD_HEIGHT as HEIGHT,
    CARD_INK,
    CARD_WIDTH as WIDTH,
    CardBackdrop,
    CardBrand
} from '@/ui/components/ShareCardArt'
import { CHART_INK } from '@/ui/constants/chart'
import { formatSpeed } from '@/ui/utils/model-health'
import {
    PERFORMANCE_RANGES,
    type PerformanceRange,
    type PerformanceReport
} from '@/ui/utils/performance-report'
import { headlineStats } from './headline-stats'
import { PerformanceChartSvg, type ChartNode } from './PerformanceChartSvg'
import { shorten } from '@/ui/utils/shorten'

const EDGE = 48
const CHART_WIDTH = 640
const TABLE_X = EDGE + CHART_WIDTH + 32
const MAX_MODELS = 5

/**
 * The image people post. It is one SVG with its colors and sizes as attributes,
 * because it is turned into a picture away from the page's styles.
 */
export function ShareCard({
    report,
    range,
    nodes,
    hardware,
    ref
}: {
    report: PerformanceReport
    range: PerformanceRange
    nodes: readonly ChartNode[]
    hardware: readonly string[]
    ref: Ref<SVGSVGElement>
}) {
    const stats = headlineStats(report)
    const tileWidth = (WIDTH - EDGE * 2 - 16 * (stats.length - 1)) / stats.length
    const shownNodes = nodes.filter(node => (report.nodes.get(node.id)?.best ?? null) !== null)
    const models = report.models.filter(model => model.best !== null).slice(0, MAX_MODELS)
    const date = new Date().toLocaleDateString(undefined, { dateStyle: 'medium' })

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
            <CardBackdrop />
            <text x={EDGE} y={72} fontSize={32} fontWeight={700}>
                My local AI cluster
            </text>
            <text x={EDGE} y={104} fontSize={18} fill={CHART_INK.secondary}>
                {shorten(hardware.join(' · '), 105)}
            </text>

            {stats.map((stat, index) => (
                <g key={stat.label} transform={`translate(${EDGE + index * (tileWidth + 16)} 132)`}>
                    <rect
                        width={tileWidth}
                        height={124}
                        rx={14}
                        fill={CARD_INK.solidPanel}
                        stroke={CARD_INK.panelEdge}
                    />
                    <text x={16} y={32} fontSize={15} fill={CHART_INK.secondary}>
                        {stat.label}
                    </text>
                    <text x={16} y={76} fontSize={36} fontWeight={800} fill={CARD_FILL.number}>
                        {stat.value}
                        {stat.unit && (
                            <tspan fontSize={18} fontWeight={400} dx={6} fill={CHART_INK.primary}>
                                {stat.unit}
                            </tspan>
                        )}
                    </text>
                    <text x={16} y={105} fontSize={14} fill={CHART_INK.secondary}>
                        {shorten(stat.detail, 23)}
                    </text>
                </g>
            ))}

            <rect
                x={EDGE}
                y={276}
                width={CHART_WIDTH}
                height={312}
                rx={14}
                fill={CARD_INK.solidPanel}
                stroke={CARD_INK.panelEdge}
            />
            <text x={EDGE + 16} y={306} fontSize={17} fontWeight={600}>
                Typical speed (tok/s)
            </text>
            {shownNodes.length > 1 &&
                shownNodes.slice(0, 4).map((node, index) => (
                    <g key={node.id} transform={`translate(${EDGE + 16 + index * 152} 330)`}>
                        <circle cx={5} cy={-5} r={5} fill={node.color} />
                        <text x={16} fontSize={14} fill={CHART_INK.secondary}>
                            {shorten(node.label, 16)}
                        </text>
                    </g>
                ))}
            <PerformanceChartSvg
                report={report}
                kind="speed"
                nodes={nodes}
                x={EDGE + 8}
                y={342}
                width={CHART_WIDTH - 16}
                height={236}
            />

            <rect
                x={TABLE_X - 16}
                y={276}
                width={WIDTH - EDGE - TABLE_X + 16}
                height={312}
                rx={14}
                fill={CARD_INK.solidPanel}
                stroke={CARD_INK.panelEdge}
            />
            <text x={TABLE_X} y={306} fontSize={17} fontWeight={600}>
                Best speed by model (tok/s)
            </text>
            {models.map((model, index) => (
                <g
                    key={`${model.nodeId}/${model.model}`}
                    transform={`translate(0 ${342 + index * 50})`}
                >
                    <text x={TABLE_X} fontSize={16}>
                        {shorten(model.model, 36)}
                    </text>
                    <text x={TABLE_X} y={20} fontSize={14} fill={CHART_INK.secondary}>
                        {shorten(nodes.find(node => node.id === model.nodeId)?.label ?? '', 36)}
                    </text>
                    <text
                        x={WIDTH - EDGE - 16}
                        y={8}
                        fontSize={24}
                        fontWeight={700}
                        textAnchor="end"
                    >
                        {model.best !== null && formatSpeed(model.best, model.bestEstimated)}
                    </text>
                </g>
            ))}

            <CardBrand x={EDGE} y={610} />
            <text
                x={WIDTH - EDGE}
                y={640}
                fontSize={15}
                textAnchor="end"
                fill={CHART_INK.secondary}
            >
                {PERFORMANCE_RANGES[range].label} · {date}
            </text>
        </svg>
    )
}
