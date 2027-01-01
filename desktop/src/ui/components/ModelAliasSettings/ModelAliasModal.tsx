// SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

import { useState } from 'react'
import {
    Button,
    Flex,
    FormField,
    ModalContent,
    ModalDialog,
    ModalRoot,
    Stack,
    Text,
    TextInput
} from '@nvidia/foundations-react-core'
import type { ModelDetails } from '@/shared/types/engines'
import type { ModelAlias } from '@/shared/types/model-aliases'
import getErrorString from '@/shared/utils/get-error-string'
import { DialogHeader } from '@/ui/components/DialogHeader'
import { InlineErrorBanner } from '@/ui/components/InlineErrorBanner'
import { addModel, moveModelUp } from '@/ui/utils/model-alias-draft'
import { ModelDetailText } from './ModelDetailText'

/** Adds an alias, or edits `alias` when given. Mount it only while it is open. */
export function ModelAliasModal({
    alias,
    servedModels,
    onClose
}: {
    alias?: ModelAlias
    servedModels: ReadonlyMap<string, ModelDetails>
    onClose: () => void
}) {
    const [name, setName] = useState(alias?.name ?? '')
    const [models, setModels] = useState(alias?.models ?? [])
    const [typedModel, setTypedModel] = useState('')
    const [saving, setSaving] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const suggestions = [...servedModels.keys()].filter(model => !models.includes(model))
    // A name typed but not yet added is still meant to be saved.
    const modelsToSave = addModel(models, typedModel)

    const addTypedModel = () => {
        setModels(modelsToSave)
        setTypedModel('')
    }

    const save = async (): Promise<void> => {
        setSaving(true)
        setError(null)
        try {
            await window.pairApi.modelAliases.set({
                name: name.trim(),
                models: modelsToSave,
                previousName: alias?.name
            })
            onClose()
        } catch (err) {
            setError(getErrorString(err))
            setSaving(false)
        }
    }

    return (
        <ModalRoot
            open
            onOpenChange={open => {
                if (!open) onClose()
            }}
            hideCloseButton
        >
            <ModalDialog>
                <ModalContent className="no-drag-elements max-content-modal">
                    <DialogHeader onClose={onClose}>
                        {alias ? 'Edit alias' : 'Add alias'}
                    </DialogHeader>
                    <Stack gap="4" className="pt-2 max-w-[520px]">
                        {error && <InlineErrorBanner severity="error" message={error} />}
                        <FormField
                            slotLabel="Alias"
                            slotHelp="The model name to enter in your apps."
                        >
                            <TextInput
                                aria-label="Alias"
                                value={name}
                                onValueChange={setName}
                                placeholder="coder"
                                disabled={saving}
                            />
                        </FormField>

                        <Stack gap="2">
                            <Text kind="body/semibold/sm">Models, in order of preference</Text>
                            {models.map((model, index) => (
                                <Flex key={model} align="center" justify="between" gap="2">
                                    <Text kind="body/regular/sm" className="min-w-0 break-all">
                                        {index + 1}. {model}
                                        <ModelDetailText details={servedModels.get(model)} />
                                    </Text>
                                    <Flex gap="1" className="shrink-0">
                                        <Button
                                            kind="tertiary"
                                            size="small"
                                            aria-label={`Move ${model} up`}
                                            disabled={saving || index === 0}
                                            onClick={() => setModels(moveModelUp(models, index))}
                                        >
                                            Move up
                                        </Button>
                                        <Button
                                            kind="tertiary"
                                            size="small"
                                            aria-label={`Remove ${model}`}
                                            disabled={saving}
                                            onClick={() =>
                                                setModels(models.filter(m => m !== model))
                                            }
                                        >
                                            Remove
                                        </Button>
                                    </Flex>
                                </Flex>
                            ))}
                            {suggestions.length > 0 && (
                                <Stack gap="1" align="start">
                                    <Text kind="body/regular/sm" className="text-subtle-color">
                                        Available now:
                                    </Text>
                                    {suggestions.map(model => (
                                        <Flex
                                            key={model}
                                            align="center"
                                            wrap="wrap"
                                            className="max-w-full gap-x-1"
                                        >
                                            <Button
                                                kind="secondary"
                                                size="small"
                                                className="max-w-full"
                                                aria-label={`Add ${model}`}
                                                disabled={saving}
                                                onClick={() => setModels(addModel(models, model))}
                                            >
                                                <span className="truncate">+ {model}</span>
                                            </Button>
                                            <Text kind="body/regular/sm">
                                                <ModelDetailText
                                                    details={servedModels.get(model)}
                                                />
                                            </Text>
                                        </Flex>
                                    ))}
                                </Stack>
                            )}
                            <Flex gap="2">
                                <TextInput
                                    aria-label="Model name"
                                    value={typedModel}
                                    onValueChange={setTypedModel}
                                    placeholder="Or enter an exact model name"
                                    onKeyDown={event => {
                                        if (event.key === 'Enter') addTypedModel()
                                    }}
                                    disabled={saving}
                                />
                                <Button
                                    kind="secondary"
                                    disabled={saving || typedModel.trim() === ''}
                                    onClick={addTypedModel}
                                >
                                    Add
                                </Button>
                            </Flex>
                        </Stack>

                        <Flex justify="end" gap="2">
                            <Button kind="secondary" size="small" onClick={onClose}>
                                Cancel
                            </Button>
                            <Button
                                kind="primary"
                                color="brand"
                                size="small"
                                disabled={saving || name.trim() === '' || modelsToSave.length === 0}
                                onClick={() => void save()}
                            >
                                Save
                            </Button>
                        </Flex>
                    </Stack>
                </ModalContent>
            </ModalDialog>
        </ModalRoot>
    )
}
