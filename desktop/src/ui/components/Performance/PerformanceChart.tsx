// SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useRef, useState } from 'react'
import { Flex, Stack, Text } from '@nvidia/foundations-react-core'
import { bucketIndexAt, bucketLabel } from '@/ui/utils/chart-buckets'
import { formatSpeed } from '@/ui/utils/model-health'
import type { PerformanceReport } from '@/ui/utils/performance-report'
import {
    PerformanceChartSvg,
    type ChartNode,
    type PerformanceChartKind
} from './PerformanceChartSvg'

const HEIGHT = 220
const TOOLTIP_WIDTH = 200

/** A titled chart that fits its container and shows each bucket's values on hover. */
export function PerformanceChart({
    title,
    report,
    kind,
    nodes
}: {
    title: string
    report: PerformanceReport
    kind: PerformanceChartKind
    nodes: readonly ChartNode[]
}) {
    const containerRef = useRef<HTMLDivElement>(null)
    const [width, setWidth] = useState(0)
    const [hoveredIndex, setHoveredIndex] = useState<number | null>(null)

    useEffect(() => {
        const element = containerRef.current
        if (!element) return
        const observer = new ResizeObserver(entries => {
            const next = entries[0]?.contentRect.width
            if (next !== undefined) setWidth(next)
        })
        observer.observe(element)
        return () => observer.disconnect()
    }, [])

    const valuesOf = (index: number) =>
        kind === 'speed' ? report.buckets[index].speedByNode : report.buckets[index].tokensByNode
    const shownNodes = nodes.filter(node =>
        report.buckets.some((_, index) => valuesOf(index).has(node.id))
    )
    const hovered =
        hoveredIndex === null
            ? null
            : {
                  label: bucketLabel(report.buckets[hoveredIndex].start, report.bucketMs),
                  values: valuesOf(hoveredIndex)
              }
    const hoveredX = ((hoveredIndex ?? 0) / report.buckets.length) * width

    return (
        <Stack gap="2" className="pair-paper p-4 min-w-0 flex-1 basis-[380px]">
            <Flex justify="between" align="start" wrap="wrap" className="gap-x-4 gap-y-1">
                <Text kind="body/semibold/md">{title}</Text>
                {shownNodes.length > 1 && (
                    <Flex wrap="wrap" className="gap-x-3">
                        {shownNodes.map(node => (
                            <Flex key={node.id} align="center" gap="1">
                                <span
                                    className="w-2.5 h-2.5 rounded-full shrink-0"
                                    style={{ backgroundColor: node.color }}
                                />
                                <Text kind="body/regular/sm" className="text-subtle-color">
                                    {node.label}
                                </Text>
                            </Flex>
                        ))}
                    </Flex>
                )}
            </Flex>
            <div
                ref={containerRef}
                className="relative w-full"
                style={{ height: HEIGHT }}
                onMouseMove={event => {
                    const left = event.currentTarget.getBoundingClientRect().left
                    setHoveredIndex(
                        bucketIndexAt(event.clientX - left, width, report.buckets.length)
                    )
                }}
                onMouseLeave={() => setHoveredIndex(null)}
            >
                {width > 0 && (
                    <PerformanceChartSvg
                        report={report}
                        kind={kind}
                        nodes={nodes}
                        width={width}
                        height={HEIGHT}
                        hoveredIndex={hoveredIndex}
                    />
                )}
                {shownNodes.length === 0 && (
                    <Flex
                        align="center"
                        justify="center"
                        className="absolute inset-0 pointer-events-none"
                    >
                        <Text kind="body/regular/sm" className="text-subtle-color">
                            No measured responses in this period
                        </Text>
                    </Flex>
                )}
                {hovered && hovered.values.size > 0 && (
                    <Stack
                        gap="1"
                        className="pair-paper absolute top-2 p-2 pointer-events-none z-10"
                        style={{
                            width: TOOLTIP_WIDTH,
                            backgroundColor: '#242424',
                            left: Math.min(
                                Math.max(0, width - TOOLTIP_WIDTH),
                                hoveredX > width / 2 ? hoveredX - TOOLTIP_WIDTH : hoveredX + 64
                            )
                        }}
                    >
                        <Text kind="body/regular/sm" className="text-subtle-color">
                            From {hovered.label}
                        </Text>
                        {nodes.map(node => {
                            const value = hovered.values.get(node.id)
                            if (value === undefined) return null
                            return (
                                <Flex key={node.id} align="center" gap="2">
                                    <span
                                        className="w-2.5 h-2.5 rounded-full shrink-0"
                                        style={{ backgroundColor: node.color }}
                                    />
                                    <Text kind="body/regular/sm" className="truncate grow">
                                        {node.label}
                                    </Text>
                                    <Text kind="body/semibold/sm" className="shrink-0">
                                        {kind === 'speed'
                                            ? `${formatSpeed(value, false)} tok/s`
                                            : value.toLocaleString()}
                                    </Text>
                                </Flex>
                            )
                        })}
                    </Stack>
                )}
            </div>
        </Stack>
    )
}
