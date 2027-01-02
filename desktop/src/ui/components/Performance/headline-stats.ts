// SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

import { formatFirstToken, formatShare, formatSpeed, promptReuse } from '@/ui/utils/model-health'
import type { PerformanceReport } from '@/ui/utils/performance-report'

const REUSE_LABEL = 'Prompt tokens reused'
const REQUESTS_LABEL = 'Requests'

interface HeadlineStat {
    label: string
    value: string
    unit?: string
    detail: string
}

/** The cluster's main numbers. */
export function headlineStats(report: PerformanceReport): HeadlineStat[] {
    const { fastest, combined, firstTokenMs, tokens, prompt, requests, failures } = report
    const reuse = promptReuse(prompt)
    const served = requests - failures
    return [
        {
            label: 'Fastest response',
            value: fastest ? formatSpeed(fastest.tokensPerSecond, fastest.estimated) : '–',
            unit: fastest ? 'tok/s' : undefined,
            detail: fastest?.model ?? 'None measured'
        },
        {
            label: 'Peak combined speed',
            value: combined ? formatSpeed(combined.tokensPerSecond, combined.estimated) : '–',
            unit: combined ? 'tok/s' : undefined,
            detail: combined
                ? `${combined.responses} response${combined.responses === 1 ? '' : 's'} at once`
                : 'None measured'
        },
        {
            label: 'Tokens generated',
            value: tokens === 0 ? '–' : tokens.toLocaleString(),
            detail: 'Streamed responses'
        },
        {
            label: 'Time to first token',
            value: firstTokenMs === null ? '–' : formatFirstToken(firstTokenMs),
            detail: 'Median'
        },
        {
            label: REUSE_LABEL,
            value: reuse === null ? '–' : formatShare(reuse),
            detail:
                reuse === null
                    ? 'None reported'
                    : `${prompt.cached.toLocaleString()} of ${prompt.total.toLocaleString()}`
        },
        {
            label: REQUESTS_LABEL,
            value: requests.toLocaleString(),
            detail:
                requests === 0
                    ? 'None yet'
                    : failures === 0
                      ? 'No failures'
                      : `${served.toLocaleString()} answered, ${failures.toLocaleString()} failed`
        }
    ]
}

/** The five numbers the share image has room for. Reuse replaces requests once it is known. */
export function shareStats(report: PerformanceReport): HeadlineStat[] {
    const left = promptReuse(report.prompt) === null ? REUSE_LABEL : REQUESTS_LABEL
    return headlineStats(report).filter(stat => stat.label !== left)
}
