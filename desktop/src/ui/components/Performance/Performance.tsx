// SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

import { useMemo, useState } from 'react'
import { Button, Flex, SegmentedControl, Stack, Text } from '@nvidia/foundations-react-core'
import type { NodeItem } from '@/shared/types/nodes'
import NodePerformance from '@/ui/components/NodeList/NodePerformance'
import { nodeColor } from '@/ui/constants/chart'
import { useOverviewNodes } from '@/ui/hooks/useOverviewNodes'
import { usePerformanceReport } from '@/ui/hooks/usePerformanceReport'
import { clusterHardwareLabels } from '@/shared/utils/cluster-hardware'
import { formatFirstToken, formatShare, formatSpeed, promptReuse } from '@/ui/utils/model-health'
import {
    PERFORMANCE_RANGES,
    type PerformanceRange,
    type PerformanceReport
} from '@/ui/utils/performance-report'
import { headlineStats } from './headline-stats'
import { PerformanceChart } from './PerformanceChart'
import type { ChartNode } from './PerformanceChartSvg'
import { ShareModal } from './ShareModal'

const RANGE_ITEMS = Object.entries(PERFORMANCE_RANGES).map(([value, { label }]) => ({
    value,
    children: label
}))

function isPerformanceRange(value: string): value is PerformanceRange {
    return value in PERFORMANCE_RANGES
}

function ModelTable({ report, nodes }: { report: PerformanceReport; nodes: readonly ChartNode[] }) {
    const cell = 'py-1.5 pr-4 text-right whitespace-nowrap'
    return (
        <Stack gap="2" className="pair-paper p-4">
            <Text kind="body/semibold/md">Models by best speed</Text>
            {report.models.length === 0 ? (
                <Text kind="body/regular/sm" className="text-subtle-color">
                    No requests in this period
                </Text>
            ) : (
                <div className="overflow-x-auto">
                    <table className="w-full text-sm tabular-nums">
                        <thead>
                            <tr className="text-subtle-color">
                                <th className="py-1 pr-4 text-left font-normal">Model</th>
                                <th className="py-1 pr-4 text-left font-normal">Node</th>
                                <th className={`${cell} font-normal`}>Best tok/s</th>
                                <th className={`${cell} font-normal`}>Typical tok/s</th>
                                <th className={`${cell} font-normal`}>First token</th>
                                <th className={`${cell} font-normal`}>Prompt cache</th>
                                <th className={`${cell} font-normal`}>Tokens</th>
                                <th className={`${cell} font-normal`}>Requests</th>
                            </tr>
                        </thead>
                        <tbody>
                            {report.models.map(row => {
                                const reuse = promptReuse(row.prompt)
                                return (
                                    <tr key={`${row.nodeId}/${row.model}`}>
                                        <td className="py-1.5 pr-4 break-all">{row.model}</td>
                                        <td className="py-1.5 pr-4 whitespace-nowrap">
                                            {nodes.find(node => node.id === row.nodeId)?.label}
                                        </td>
                                        <td className={`${cell} font-semibold`}>
                                            {row.best === null
                                                ? '–'
                                                : formatSpeed(row.best, row.bestEstimated)}
                                        </td>
                                        <td className={cell}>
                                            {row.typical === null
                                                ? '–'
                                                : formatSpeed(row.typical, false)}
                                        </td>
                                        <td className={cell}>
                                            {row.firstTokenMs === null
                                                ? '–'
                                                : formatFirstToken(row.firstTokenMs)}
                                        </td>
                                        <td className={cell}>
                                            {reuse === null ? '–' : formatShare(reuse)}
                                        </td>
                                        <td className={cell}>
                                            {row.tokens === 0 ? '–' : row.tokens.toLocaleString()}
                                        </td>
                                        <td className={cell}>{row.requests.toLocaleString()}</td>
                                    </tr>
                                )
                            })}
                        </tbody>
                    </table>
                </div>
            )}
        </Stack>
    )
}

/** One node's totals for the period above its live hardware graph. */
function NodePanel({ node, report }: { node: NodeItem; report: PerformanceReport }) {
    const summary = report.nodes.get(node.id)
    const facts: string[] = []
    if (summary) {
        if (summary.best !== null) {
            facts.push(`Best ${formatSpeed(summary.best, summary.bestEstimated)} tok/s`)
        }
        if (summary.typical !== null) {
            facts.push(`Typical ${formatSpeed(summary.typical, false)} tok/s`)
        }
        const reuse = promptReuse(summary.prompt)
        if (reuse !== null) facts.push(`Prompt cache ${formatShare(reuse)} reused`)
        if (summary.tokens > 0) facts.push(`${summary.tokens.toLocaleString()} tokens`)
        facts.push(`${summary.requests.toLocaleString()} requests`)
    }
    return (
        <Stack gap="2" className="pair-paper p-4">
            <Flex justify="between" wrap="wrap" className="gap-x-4">
                <Text kind="body/semibold/md">{node.name}</Text>
                <Text kind="body/regular/sm" className="text-subtle-color">
                    {facts.length > 0 ? facts.join(' · ') : 'No requests in this period'}
                </Text>
            </Flex>
            {node.status === 'offline' ? (
                <Text kind="body/regular/sm" className="text-subtle-color">
                    Offline
                </Text>
            ) : (
                <NodePerformance node={node} />
            )}
        </Stack>
    )
}

/** Speed and usage of the whole cluster, from the jobs the service has saved. */
export default function Performance() {
    const [range, setRange] = useState<PerformanceRange>('day')
    const [sharing, setSharing] = useState(false)
    const nodes = useOverviewNodes()
    const nodeKey = nodes
        .map(node => node.id)
        .sort()
        .join('\n')
    // Sorted by ID, so a node keeps its color when another goes offline.
    const nodeIds = useMemo(() => nodeKey.split('\n'), [nodeKey])
    const report = usePerformanceReport(nodeIds, range)
    const chartNodes = nodeIds.map(
        (id, index): ChartNode => ({
            id,
            label: nodes.find(node => node.id === id)?.name ?? '',
            color: nodeColor(index)
        })
    )

    return (
        <Stack gap="4" className="font-sans grow min-h-0 w-full overflow-y-auto px-2 pb-6 relative">
            <Flex justify="between" align="center" wrap="wrap" gap="3" className="px-1">
                <Stack gap="0" className="min-w-0">
                    <Text kind="body/bold/lg">Cluster performance</Text>
                    <Text kind="body/regular/sm" className="text-subtle-color">
                        {clusterHardwareLabels(nodes).join(' · ')}
                    </Text>
                </Stack>
                <Flex align="center" wrap="wrap" gap="3">
                    <SegmentedControl
                        aria-label="Time period"
                        size="small"
                        items={RANGE_ITEMS}
                        value={range}
                        onValueChange={value => {
                            if (isPerformanceRange(value)) setRange(value)
                        }}
                    />
                    <Button
                        kind="primary"
                        color="brand"
                        size="small"
                        disabled={!report?.fastest}
                        onClick={() => setSharing(true)}
                    >
                        Share
                    </Button>
                </Flex>
            </Flex>

            {report ? (
                <>
                    <div className="grid gap-4 grid-cols-[repeat(auto-fit,minmax(180px,1fr))]">
                        {headlineStats(report).map(stat => (
                            <Stack key={stat.label} gap="1" className="pair-paper p-4 min-w-0">
                                <Text kind="body/regular/sm" className="text-subtle-color">
                                    {stat.label}
                                </Text>
                                <span className="text-3xl font-semibold whitespace-nowrap">
                                    {stat.value}
                                    {stat.unit && (
                                        <span className="text-base font-normal"> {stat.unit}</span>
                                    )}
                                </span>
                                <Text
                                    kind="body/regular/sm"
                                    className="text-subtle-color truncate"
                                    title={stat.detail}
                                >
                                    {stat.detail}
                                </Text>
                            </Stack>
                        ))}
                    </div>
                    <Flex wrap="wrap" gap="4">
                        <PerformanceChart
                            title="Typical speed (tok/s)"
                            report={report}
                            kind="speed"
                            nodes={chartNodes}
                        />
                        <PerformanceChart
                            title="Tokens generated"
                            report={report}
                            kind="tokens"
                            nodes={chartNodes}
                        />
                    </Flex>
                    <ModelTable report={report} nodes={chartNodes} />
                    {nodes.map(node => (
                        <NodePanel key={node.id} node={node} report={report} />
                    ))}
                    <Text kind="body/regular/sm" className="text-subtle-color px-1">
                        Speed and tokens cover streamed responses from OpenAI-compatible servers.
                        Requests cover every engine. Prompt cache is the share of prompt tokens a
                        server did not have to read again, when it reports this.
                    </Text>
                </>
            ) : (
                <Flex justify="center" className="py-12">
                    <span className="spinner-element-large" role="status" aria-label="Loading" />
                </Flex>
            )}

            {sharing && report && (
                <ShareModal
                    report={report}
                    range={range}
                    nodes={chartNodes}
                    hardware={clusterHardwareLabels(nodes)}
                    onClose={() => setSharing(false)}
                />
            )}
        </Stack>
    )
}
