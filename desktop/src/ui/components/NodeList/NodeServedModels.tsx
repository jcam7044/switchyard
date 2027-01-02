// SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

import { useMemo } from 'react'
import { Flex, Stack, Text } from '@nvidia/foundations-react-core'
import type { ModelDetails } from '@/shared/types/engines'
import { EngineDisplayNames } from '@/shared/constants/engines'
import { useEngineModelsStore } from '@/ui/stores/engine-models.store'
import { useEngineStatusStore } from '@/ui/stores/engine-status.store'
import { useWorkloadsStore } from '@/ui/stores/workloads.store'
import {
    modelFailureLabel,
    modelHealthForNode,
    promptReuseLabel,
    speedLabels,
    type ModelHealth
} from '@/ui/utils/model-health'
import { modelDetailLabels } from '@/ui/utils/model-details'
import { servedModelNames } from '@/ui/utils/served-model-names'

const HEALTH_TITLE =
    'Typical speed and failures over the last 20 requests in the past 24 hours. ' +
    'Speed is measured on streamed responses. Prompt cache is the share of prompt tokens ' +
    'the server did not have to read again; new conversations lower it.'

function ModelDetailsText({ details }: { details: ModelDetails | undefined }) {
    const labels = modelDetailLabels(details)
    if (labels.length === 0) return null
    return (
        <Text kind="body/regular/sm" className="text-subtle-color">
            {labels.join(' · ')}
        </Text>
    )
}

function ModelHealthText({ health }: { health: ModelHealth | undefined }) {
    if (!health) {
        return (
            <Text kind="body/regular/sm" className="text-subtle-color">
                No recent requests
            </Text>
        )
    }
    const labels = [...speedLabels(health), promptReuseLabel(health)].filter(
        label => label !== null
    )
    return (
        <Text kind="body/regular/sm" className="text-subtle-color" title={HEALTH_TITLE}>
            {labels.map(label => `${label} · `)}
            <span
                style={
                    health.failures > 0 ? { color: 'var(--text-color-feedback-danger)' } : undefined
                }
            >
                {modelFailureLabel(health)}
            </span>
        </Text>
    )
}

/**
 * The models a node's OpenAI-compatible server lists, with each one's details,
 * recent speed and failures; nothing when it lists none.
 */
export default function NodeServedModels({ nodeId }: { nodeId: string }) {
    const processStatus = useEngineStatusStore(
        s => s.statusByNode.get(nodeId)?.get('openai')?.processStatus
    )
    const engineModels = useEngineModelsStore(s => s.models.get(`${nodeId}:openai`))
    const workloads = useWorkloadsStore(s => s.workloads)
    const healthByModel = useMemo(
        () => modelHealthForNode(workloads.values(), nodeId, Date.now()),
        [workloads, nodeId]
    )
    const names = servedModelNames(processStatus, engineModels)

    if (names.length === 0) return null

    return (
        <Stack className="min-w-0 ml-1" gap="1">
            <Text kind="body/regular/sm" className="text-subtle-color">
                {EngineDisplayNames.openai} models:
            </Text>
            {names.map(name => (
                <Flex key={name} align="center" wrap="wrap" className="min-w-0 gap-x-3">
                    <Text
                        kind="body/regular/sm"
                        className="min-w-0 max-w-full truncate"
                        title={name}
                    >
                        {name}
                    </Text>
                    <ModelDetailsText
                        details={engineModels?.models.find(model => model.name === name)?.details}
                    />
                    <ModelHealthText health={healthByModel.get(name)} />
                </Flex>
            ))}
        </Stack>
    )
}
