// SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

import { WorkloadStates } from '@/shared/constants/workloads'
import { EngineType } from '@/shared/types/engines'

export type WorkloadState = (typeof WorkloadStates)[number]

export interface Workload {
    id: string
    model: string
    engine: EngineType
    state: WorkloadState
    /**
     * Owner/origin node of the workload — the node whose proxy received the
     * request. This is the identity half of the backend's `(originatedFrom, id)`
     * global catalog key (workload ids are a per-node proxy counter, so they
     * collide across nodes; `originatedFrom` disambiguates).
     */
    originatedFrom: string | null
    /**
     * Node the workload was routed to / scheduled on — where it actually ran,
     * as opposed to `originatedFrom` (where it came from). Optional/additive:
     * absent until the scheduler picks a target (e.g. a still-queued workload).
     * Use `workloadExecutionNodeId` for "which node is this job on" UI.
     */
    scheduledOn?: string | null
    createdAt: number
    startedAt: number | null
    completedAt: number | null
    error: string | null
    requesterId: string | null
    /** Speed of a completed, streamed response. Measured for OpenAI-compatible servers only. */
    performance?: WorkloadPerformance
    /**
     * Nodes where `model` failed this request. A request that failed over completes on
     * another node, so `state` alone would hide the failure.
     */
    failedOn?: string[]
    /** The model alias the client requested; `model` is the one used for it. */
    alias?: string
    /** Failures of the alias's other models, tried before or after `model`. */
    fallbackFrom?: ModelFailure[]
}

export interface ModelFailure {
    model: string
    nodeId: string
}

/** Prompt length, and how much of it the server reused from its cache. */
export interface PromptTokens {
    total: number
    cached: number
}

export interface WorkloadPerformance {
    /** Dispatch to first output, including engine queueing and prompt reading. */
    firstTokenMs: number
    /** First output to last output. */
    generationMs: number
    outputTokens: number
    /** The server reported no token usage, so `outputTokens` counts output events. */
    outputTokensEstimated: boolean
    /** Absent when the server did not report its prompt cache. */
    prompt?: PromptTokens
}
