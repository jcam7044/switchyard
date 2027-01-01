// SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

import { useState } from 'react'
import { Button, Flex, Stack, Text } from '@nvidia/foundations-react-core'
import type { ModelAlias } from '@/shared/types/model-aliases'
import getErrorString from '@/shared/utils/get-error-string'
import { ConfirmModal } from '@/ui/components/ConfirmModal'
import { InlineErrorBanner } from '@/ui/components/InlineErrorBanner'
import { useServedOpenAiModels } from '@/ui/hooks/useServedOpenAiModels'
import { useModelAliasesStore } from '@/ui/stores/model-aliases.store'
import { ModelAliasModal } from './ModelAliasModal'
import { ModelDetailText } from './ModelDetailText'

export default function ModelAliasSettings() {
    const aliases = useModelAliasesStore(state => state.aliases)
    const servedModels = useServedOpenAiModels()
    // `null` is closed; an empty object is a new alias.
    const [editing, setEditing] = useState<{ alias?: ModelAlias } | null>(null)
    const [removing, setRemoving] = useState<string | null>(null)
    const [error, setError] = useState<string | null>(null)

    const remove = async (name: string): Promise<void> => {
        setError(null)
        try {
            await window.pairApi.modelAliases.remove(name)
        } catch (err) {
            setError(getErrorString(err))
        }
    }

    return (
        <Stack gap="4" className="py-8 px-3">
            {error && <InlineErrorBanner severity="error" message={error} />}
            <Flex align="start" justify="between" gap="4">
                <Stack gap="1" className="min-w-0">
                    <Text kind="body/semibold/md">Model aliases</Text>
                    <Text kind="body/regular/sm" className="text-subtle-color">
                        Use one name in your apps for models on OpenAI-compatible servers. The first
                        available model answers. Aliases are shared with every paired node.
                    </Text>
                </Stack>
                <Button
                    kind="primary"
                    color="brand"
                    size="small"
                    className="shrink-0"
                    disabled={aliases === null}
                    onClick={() => setEditing({})}
                >
                    Add alias
                </Button>
            </Flex>

            {aliases === null && (
                <Text kind="body/regular/sm" className="text-subtle-color">
                    Aliases are unavailable while the service is starting or stopped.
                </Text>
            )}
            {aliases?.length === 0 && (
                <Text kind="body/regular/sm" className="text-subtle-color">
                    No aliases yet.
                </Text>
            )}

            {aliases?.map(alias => (
                <Flex
                    key={alias.name}
                    align="start"
                    justify="between"
                    gap="4"
                    className="pair-paper p-4"
                >
                    <Stack gap="1" className="min-w-0">
                        <Text kind="body/semibold/md" className="break-all">
                            {alias.name}
                        </Text>
                        {alias.models.map((model, index) => (
                            <Text
                                key={model}
                                kind="body/regular/sm"
                                className="text-subtle-color break-all"
                            >
                                {index + 1}. {model}
                                {!servedModels.has(model) && ' (not available now)'}
                                <ModelDetailText details={servedModels.get(model)} />
                            </Text>
                        ))}
                    </Stack>
                    <Flex gap="2" className="shrink-0">
                        <Button
                            kind="secondary"
                            size="small"
                            aria-label={`Edit ${alias.name}`}
                            onClick={() => setEditing({ alias })}
                        >
                            Edit
                        </Button>
                        <Button
                            kind="tertiary"
                            color="danger"
                            size="small"
                            aria-label={`Remove ${alias.name}`}
                            onClick={() => setRemoving(alias.name)}
                        >
                            Remove
                        </Button>
                    </Flex>
                </Flex>
            ))}

            {editing && (
                <ModelAliasModal
                    alias={editing.alias}
                    servedModels={servedModels}
                    onClose={() => setEditing(null)}
                />
            )}
            <ConfirmModal
                open={removing !== null}
                onOpenChange={open => {
                    if (!open) setRemoving(null)
                }}
                title={`Remove ${removing ?? 'alias'}?`}
                message="Apps that use this name will stop working until you change them. It is removed from every paired node."
                confirmLabel="Remove"
                confirmColor="danger"
                onConfirm={() => {
                    if (removing !== null) void remove(removing)
                }}
            />
        </Stack>
    )
}
