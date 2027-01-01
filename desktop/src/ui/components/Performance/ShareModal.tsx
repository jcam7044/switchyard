// SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

import { useRef, useState } from 'react'
import {
    Button,
    Checkbox,
    Flex,
    ModalContent,
    ModalDialog,
    ModalRoot,
    Stack,
    Text
} from '@nvidia/foundations-react-core'
import getErrorString from '@/shared/utils/get-error-string'
import { DialogHeader } from '@/ui/components/DialogHeader'
import { InlineErrorBanner } from '@/ui/components/InlineErrorBanner'
import type { PerformanceRange, PerformanceReport } from '@/ui/utils/performance-report'
import { svgToPngDataUrl } from '@/ui/utils/svg-to-png'
import type { ChartNode } from './PerformanceChartSvg'
import { ShareCard } from './ShareCard'

// Twice the drawn size, so text stays sharp on high-density screens.
const IMAGE_SCALE = 2

/** Previews the share image and copies or saves it. Mount it only while it is open. */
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
    const cardRef = useRef<SVGSVGElement>(null)
    // The numbers stay as they were when the preview opened.
    const [snapshot] = useState(report)
    // Off at first: a computer's name often includes its owner's.
    const [showNames, setShowNames] = useState(false)
    const [copied, setCopied] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const shownNodes = showNames
        ? nodes
        : nodes.map((node, index) => ({ ...node, label: `Node ${index + 1}` }))

    const withImage = async (deliver: (dataUrl: string) => Promise<void> | void): Promise<void> => {
        if (!cardRef.current) return
        setError(null)
        try {
            await deliver(await svgToPngDataUrl(cardRef.current, IMAGE_SCALE))
        } catch (err) {
            setError(getErrorString(err))
        }
    }

    const copy = () =>
        withImage(async dataUrl => {
            await window.windowApi.window.copyImageToClipboard(
                dataUrl.slice(dataUrl.indexOf(',') + 1)
            )
            setCopied(true)
        })

    const save = () =>
        withImage(dataUrl => {
            const link = document.createElement('a')
            link.href = dataUrl
            link.download = `switchyard-${new Date().toISOString().slice(0, 10)}.png`
            link.click()
        })

    return (
        <ModalRoot
            open
            onOpenChange={open => {
                if (!open) onClose()
            }}
            hideCloseButton
        >
            <ModalDialog>
                <ModalContent
                    className="no-drag-elements"
                    style={{ width: 'min(960px, 92vw)', maxWidth: 'none' }}
                >
                    <DialogHeader onClose={onClose}>Share cluster performance</DialogHeader>
                    <Stack gap="4" className="pt-4">
                        <ShareCard
                            ref={cardRef}
                            report={snapshot}
                            range={range}
                            nodes={shownNodes}
                            hardware={hardware}
                        />
                        {error && <InlineErrorBanner message={error} />}
                        <Flex justify="between" align="center" wrap="wrap" gap="3">
                            <Checkbox
                                checked={showNames}
                                onCheckedChange={checked => {
                                    setShowNames(checked === true)
                                    setCopied(false)
                                }}
                                slotLabel="Show node names"
                            />
                            <Flex align="center" gap="2">
                                {copied && (
                                    <Text kind="body/regular/sm" role="status">
                                        Copied
                                    </Text>
                                )}
                                <Button kind="secondary" size="small" onClick={() => void save()}>
                                    Save image
                                </Button>
                                <Button
                                    kind="primary"
                                    color="brand"
                                    size="small"
                                    onClick={() => void copy()}
                                >
                                    Copy image
                                </Button>
                            </Flex>
                        </Flex>
                    </Stack>
                </ModalContent>
            </ModalDialog>
        </ModalRoot>
    )
}
