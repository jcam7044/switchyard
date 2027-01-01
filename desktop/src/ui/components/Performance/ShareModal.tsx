// SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

import { useState } from 'react'
import { Checkbox } from '@nvidia/foundations-react-core'
import { ShareImageModal } from '@/ui/components/ShareImageModal'
import type { PerformanceRange, PerformanceReport } from '@/ui/utils/performance-report'
import type { ChartNode } from './PerformanceChartSvg'
import { ShareCard } from './ShareCard'

/** Shares the cluster's numbers as an image. Mount it only while it is open. */
export function ShareModal({
    report,
    range,
    nodes,
    hardware,
    onClose
}: {
    report: PerformanceReport
    range: PerformanceRange
    nodes: readonly ChartNode[]
    hardware: readonly string[]
    onClose: () => void
}) {
    // The numbers stay as they were when the preview opened.
    const [snapshot] = useState(report)
    // Off at first: a computer's name often includes its owner's.
    const [showNames, setShowNames] = useState(false)
    const shownNodes = showNames
        ? nodes
        : nodes.map((node, index) => ({ ...node, label: `Node ${index + 1}` }))

    return (
        <ShareImageModal
            title="Share cluster performance"
            fileName="switchyard"
            card={ref => (
                <ShareCard
                    ref={ref}
                    report={snapshot}
                    range={range}
                    nodes={shownNodes}
                    hardware={hardware}
                />
            )}
            options={
                <Checkbox
                    checked={showNames}
                    onCheckedChange={checked => setShowNames(checked === true)}
                    slotLabel="Show node names"
                />
            }
            onClose={onClose}
        />
    )
}
