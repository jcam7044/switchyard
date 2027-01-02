// SPDX-FileCopyrightText: Copyright (c) 2026 Jason Cameron
// SPDX-License-Identifier: Apache-2.0

import { Button, Flex, Stack, Text } from '@nvidia/foundations-react-core'
import type { BenchmarkResult } from '@/shared/types/benchmark'
import {
    benchmarkStats,
    followUpLabels,
    peakLoad,
    previousResult,
    singleSpeed,
    speedChange
} from '@/ui/utils/benchmark-results'
import { formatFirstToken, formatSpeed } from '@/ui/utils/model-health'
import { LoadChartSvg } from './LoadChartSvg'

function formatTime(time: number): string {
    return new Date(time).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
}

/** Every run of one model, so a change of settings can be compared. */
function RunTable({
    runs,
    onShare,
    onRemove
}: {
    runs: readonly BenchmarkResult[]
    onShare: (result: BenchmarkResult) => void
    onRemove: (id: string) => void
}) {
    const cell = 'py-1 pr-4 text-right whitespace-nowrap'
    return (
        <div className="overflow-x-auto">
            <table className="w-full text-sm tabular-nums">
                <thead>
                    <tr className="text-subtle-color">
                        <th className="py-1 pr-4 text-left font-normal">Run</th>
                        <th className={`${cell} font-normal`}>Answers</th>
                        <th className={`${cell} font-normal`}>Speed</th>
                        <th className={`${cell} font-normal`}>Change</th>
                        <th className={`${cell} font-normal`}>Top combined</th>
                        <th className={`${cell} font-normal`}>First token</th>
                        <th className={`${cell} font-normal`}>Prompt reading</th>
                        <th className={`${cell} font-normal`}>Follow-up</th>
                        <th aria-label="Actions" />
                    </tr>
                </thead>
                <tbody>
                    {runs.map(run => {
                        const speed = singleSpeed(run)
                        const peak = peakLoad(run)
                        return (
                            <tr key={run.id}>
                                <td className="py-1 pr-4 whitespace-nowrap">
                                    {formatTime(run.completedAt)}
                                </td>
                                <td className={cell}>{run.answerTokens} tokens</td>
                                <td className={`${cell} font-semibold`}>
                                    {speed === null ? '–' : formatSpeed(speed, run.estimated)}
                                </td>
                                <td className={cell}>
                                    {speedChange(run, previousResult(runs, run)) ?? '–'}
                                </td>
                                <td className={cell}>
                                    {peak ? formatSpeed(peak.combined, run.estimated) : '–'}
                                </td>
                                <td className={cell}>{formatFirstToken(run.firstTokenMs)}</td>
                                <td className={cell}>
                                    {run.promptSpeed === null
                                        ? '–'
                                        : Math.round(run.promptSpeed).toLocaleString()}
                                </td>
                                <td className={cell}>{followUpLabels(run)?.time ?? '–'}</td>
                                <td className="py-1 text-right whitespace-nowrap">
                                    <Button
                                        kind="tertiary"
                                        size="small"
                                        onClick={() => onShare(run)}
                                    >
                                        Share
                                    </Button>
                                    <Button
                                        kind="tertiary"
                                        size="small"
                                        onClick={() => onRemove(run.id)}
                                    >
                                        Remove
                                    </Button>
                                </td>
                            </tr>
                        )
                    })}
                </tbody>
            </table>
        </div>
    )
}

/** One model's latest result above all of its runs. `runs` is newest first and not empty. */
export function ModelResults({
    runs,
    onShare,
    onRemove
}: {
    runs: readonly BenchmarkResult[]
    onShare: (result: BenchmarkResult) => void
    onRemove: (id: string) => void
}) {
    const latest = runs[0]
    const stats = benchmarkStats(latest, speedChange(latest, previousResult(runs, latest)))
    return (
        <Stack gap="3" className="pair-paper p-4">
            <Stack gap="0">
                <Text kind="body/semibold/md" className="break-all">
                    {latest.model}
                </Text>
                <Text kind="body/regular/sm" className="text-subtle-color">
                    {latest.hardware.join(' · ')}
                </Text>
            </Stack>
            <Flex wrap="wrap" gap="6">
                <div className="grid grid-cols-2 gap-x-6 gap-y-4 content-start">
                    {stats.map(stat => (
                        <Stack key={stat.label} gap="0">
                            <Text kind="body/regular/sm" className="text-subtle-color">
                                {stat.label}
                            </Text>
                            <span className="text-3xl font-semibold whitespace-nowrap">
                                {stat.value}
                                {stat.unit && (
                                    <span className="text-base font-normal"> {stat.unit}</span>
                                )}
                            </span>
                            <Text kind="body/regular/sm" className="text-subtle-color">
                                {stat.detail}
                            </Text>
                        </Stack>
                    ))}
                </div>
                <Stack gap="1" className="grow min-w-0 basis-80">
                    <Text kind="body/regular/sm" className="text-subtle-color">
                        Combined speed (tok/s) by requests at once
                    </Text>
                    <div className="overflow-x-auto">
                        <LoadChartSvg
                            loads={latest.loads}
                            estimated={latest.estimated}
                            width={420}
                            height={180}
                            fontSize={13}
                        />
                    </div>
                </Stack>
            </Flex>
            <RunTable runs={runs} onShare={onShare} onRemove={onRemove} />
        </Stack>
    )
}
