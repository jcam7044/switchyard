// SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

import { useMemo } from 'react'
import type { ModelDetails } from '@/shared/types/engines'
import { useEngineModelsStore } from '@/ui/stores/engine-models.store'
import { useEngineStatusStore } from '@/ui/stores/engine-status.store'
import { combineModelDetails } from '@/ui/utils/model-details'
import { servedModelNames } from '@/ui/utils/served-model-names'

/**
 * Every model the OpenAI-compatible servers on this node and its peers list
 * now, sorted by name, with the details that hold on all of them.
 */
export function useServedOpenAiModels(): ReadonlyMap<string, ModelDetails> {
    const statusByNode = useEngineStatusStore(state => state.statusByNode)
    const models = useEngineModelsStore(state => state.models)
    return useMemo(() => {
        const served = new Map<string, ModelDetails>()
        for (const [nodeId, engines] of statusByNode) {
            const engineModels = models.get(`${nodeId}:openai`)
            const names = servedModelNames(engines.get('openai')?.processStatus, engineModels)
            for (const name of names) {
                const details = engineModels?.models.find(model => model.name === name)?.details
                served.set(name, combineModelDetails(served.get(name) ?? {}, details ?? {}))
            }
        }
        return new Map([...served].sort(([a], [b]) => a.localeCompare(b)))
    }, [statusByNode, models])
}
