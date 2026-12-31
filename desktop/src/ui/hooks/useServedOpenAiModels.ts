// SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

import { useMemo } from 'react'
import { useEngineModelsStore } from '@/ui/stores/engine-models.store'
import { useEngineStatusStore } from '@/ui/stores/engine-status.store'
import { servedModelNames } from '@/ui/utils/served-model-names'

/** Every model the OpenAI-compatible servers on this node and its peers list now. */
export function useServedOpenAiModels(): string[] {
    const statusByNode = useEngineStatusStore(state => state.statusByNode)
    const models = useEngineModelsStore(state => state.models)
    return useMemo(() => {
        const names = new Set<string>()
        for (const [nodeId, engines] of statusByNode) {
            const served = servedModelNames(
                engines.get('openai')?.processStatus,
                models.get(`${nodeId}:openai`)
            )
            for (const name of served) names.add(name)
        }
        return [...names].sort((a, b) => a.localeCompare(b))
    }, [statusByNode, models])
}
