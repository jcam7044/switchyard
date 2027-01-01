// SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

import { useRef, useState, type ReactNode, type Ref } from 'react'
import {
    Button,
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
import { svgToPngDataUrl } from '@/ui/utils/svg-to-png'

// Twice the drawn size, so text stays sharp on high-density screens.
const IMAGE_SCALE = 2

/** Previews a share image and copies or saves it. Mount it only while it is open. */
export function ShareImageModal({
    title,
    fileName,
    card,
    options,
    onClose
}: {
    title: string
    /** Without the date and extension. */
    fileName: string
    /** Draws the image as one SVG, attached to the given ref. */
    card: (ref: Ref<SVGSVGElement>) => ReactNode
    /** Controls that change the image. */
    options?: ReactNode
    onClose: () => void
}) {
    const cardRef = useRef<SVGSVGElement>(null)
    const [copied, setCopied] = useState(false)
    const [error, setError] = useState<string | null>(null)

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
            link.download = `${fileName}-${new Date().toISOString().slice(0, 10)}.png`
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
                    <DialogHeader onClose={onClose}>{title}</DialogHeader>
                    <Stack gap="4" className="pt-4">
                        {card(cardRef)}
                        {error && <InlineErrorBanner message={error} />}
                        <Flex justify="between" align="center" wrap="wrap" gap="3">
                            {/* Changing the image makes the copy out of date. */}
                            <div onClick={() => setCopied(false)}>{options}</div>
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
