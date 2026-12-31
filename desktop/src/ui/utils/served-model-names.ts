// SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

import type { EngineModels, EngineProcessStatus } from '@/shared/types/engines'

/**
 * The models an engine is serving right now, by the exact ID clients request.
 * Empty unless the engine is running, because a stopped engine can keep its
 * last known list.
 */
export function servedModelNames(
    processStatus: EngineProcessStatus | undefined,
    engineModels: EngineModels | undefined
): string[] {
    if (processStatus !== 'running' || !engineModels) return []
    return [...new Set(engineModels.models.map(model => model.name))]
}
