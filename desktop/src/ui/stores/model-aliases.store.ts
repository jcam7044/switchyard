// SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

import { create } from 'zustand'
import type { ModelAlias } from '@/shared/types/model-aliases'

interface ModelAliasesStore {
    /** Null until the list has been read, or when it could not be. */
    aliases: ModelAlias[] | null
    initialize: () => Promise<void>
    refresh: () => Promise<void>
    cleanup: () => void
}

let unsubscribe: (() => void) | null = null
let pushes = 0

/** Model aliases, filled only by the service's snapshots and change events. */
export const useModelAliasesStore = create<ModelAliasesStore>((set, get) => ({
    aliases: null,

    initialize: async () => {
        get().cleanup()
        if (!window.pairApi) return
        unsubscribe = window.pairApi.modelAliases.onChanged(aliases => {
            pushes += 1
            set({ aliases })
        })
        await get().refresh()
    },

    refresh: async () => {
        const pushesBefore = pushes
        try {
            const aliases = await window.pairApi.modelAliases.getAll()
            // A change that arrived during the read is newer than its reply.
            if (pushes === pushesBefore) set({ aliases })
        } catch {
            if (pushes === pushesBefore) set({ aliases: null })
        }
    },

    cleanup: () => {
        unsubscribe?.()
        unsubscribe = null
        set({ aliases: null })
    }
}))
