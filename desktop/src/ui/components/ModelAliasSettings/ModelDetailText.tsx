// SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

import type { ModelDetails } from '@/shared/types/engines'
import { modelDetailLabels } from '@/ui/utils/model-details'

/** A model's details in parentheses after its name; nothing when none are known. */
export function ModelDetailText({ details }: { details: ModelDetails | undefined }) {
    const labels = modelDetailLabels(details)
    if (labels.length === 0) return null
    return <span className="text-subtle-color break-normal"> ({labels.join(' · ')})</span>
}
