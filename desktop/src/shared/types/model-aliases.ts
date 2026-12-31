// SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

/** A name clients can request in place of a model, shared by every paired node. */
export interface ModelAlias {
    name: string
    /** Models to use, in order of preference. */
    models: string[]
}

export interface ModelAliasEdit extends ModelAlias {
    /** The alias being edited. Absent when adding one. */
    previousName?: string
}
