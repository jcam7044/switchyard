// SPDX-FileCopyrightText: Copyright (c) 2026 Jason Cameron
// SPDX-License-Identifier: Apache-2.0

import { useState } from 'react'
import { Button, Checkbox, Flex, ProgressBar, Stack, Text } from '@nvidia/foundations-react-core'
import type { BenchmarkResult, BenchmarkState } from '@/shared/types/benchmark'
import getErrorString from '@/shared/utils/get-error-string'
import { InlineErrorBanner } from '@/ui/components/InlineErrorBanner'
import { ShareImageModal } from '@/ui/components/ShareImageModal'
import { useServedOpenAiModels } from '@/ui/hooks/useServedOpenAiModels'
import { useBenchmarkStore } from '@/ui/stores/benchmark.store'
import { previousResult, resultsByModel, speedChange } from '@/ui/utils/benchmark-results'
import { BenchmarkCard } from './BenchmarkCard'
import { ModelResults } from './ModelResults'

function Progress({ state }: { state: BenchmarkState }) {
    return (
        <Stack gap="2" role="status">
            <Text kind="body/regular/sm" className="break-all">
                {state.current ? `${state.current.model}: ${state.current.step}` : 'Starting'}
            </Text>
            <ProgressBar
                aria-label="Benchmark progress"
                size="small"
                kind="determinate"
                value={(state.completedSteps / Math.max(state.totalSteps, 1)) * 100}
            />
        </Stack>
    )
}

/** Runs the same speed test on chosen models and keeps the results to compare and share. */
export default function Benchmark() {
    const state = useBenchmarkStore(store => store.state)
    const served = useServedOpenAiModels()
    const [unchecked, setUnchecked] = useState<ReadonlySet<string>>(new Set())
    const [sharing, setSharing] = useState<BenchmarkResult | null>(null)
    const [error, setError] = useState<string | null>(null)
    const running = state.status === 'running'
    const models = [...served.keys()]
    const chosen = models.filter(model => !unchecked.has(model))

    const attempt = (action: Promise<BenchmarkState>) => {
        setError(null)
        action.catch((err: Error) => setError(getErrorString(err)))
    }

    return (
        <Stack gap="4" className="font-sans grow min-h-0 w-full overflow-y-auto px-2 pb-6 relative">
            <Stack gap="3" className="pair-paper p-4">
                <Flex justify="between" align="center" wrap="wrap" gap="3">
                    <Stack gap="0" className="min-w-0">
                        <Text kind="body/bold/lg">Benchmark</Text>
                        <Text kind="body/regular/sm" className="text-subtle-color">
                            Runs the same test on each model: single requests, a long prompt, then
                            2, 4 and 8 requests at once. Your machines will be busy until it ends.
                        </Text>
                    </Stack>
                    {running ? (
                        <Button
                            kind="secondary"
                            size="small"
                            onClick={() => attempt(window.windowApi.benchmark.stop())}
                        >
                            Stop
                        </Button>
                    ) : (
                        <Button
                            kind="primary"
                            color="brand"
                            size="small"
                            disabled={chosen.length === 0}
                            onClick={() => attempt(window.windowApi.benchmark.start(chosen))}
                        >
                            Start benchmark
                        </Button>
                    )}
                </Flex>
                {running ? (
                    <Progress state={state} />
                ) : models.length === 0 ? (
                    <Text kind="body/regular/sm" className="text-subtle-color">
                        No OpenAI-compatible server is running a model right now.
                    </Text>
                ) : (
                    <Flex wrap="wrap" className="gap-x-6 gap-y-2">
                        {models.map(model => (
                            <Checkbox
                                key={model}
                                checked={!unchecked.has(model)}
                                onCheckedChange={checked => {
                                    const next = new Set(unchecked)
                                    if (checked === true) next.delete(model)
                                    else next.add(model)
                                    setUnchecked(next)
                                }}
                                slotLabel={model}
                            />
                        ))}
                    </Flex>
                )}
                {error && <InlineErrorBanner message={error} />}
                {state.problems.map(({ model, message }) => (
                    <InlineErrorBanner key={model} message={`${model}: ${message}`} />
                ))}
            </Stack>

            {[...resultsByModel(state.results)].map(([model, runs]) => (
                <ModelResults
                    key={model}
                    runs={runs}
                    onShare={setSharing}
                    onRemove={id => attempt(window.windowApi.benchmark.remove(id))}
                />
            ))}

            {sharing && (
                <ShareImageModal
                    title="Share benchmark"
                    fileName="switchyard-benchmark"
                    card={ref => (
                        <BenchmarkCard
                            ref={ref}
                            result={sharing}
                            change={speedChange(sharing, previousResult(state.results, sharing))}
                        />
                    )}
                    onClose={() => setSharing(null)}
                />
            )}
        </Stack>
    )
}
