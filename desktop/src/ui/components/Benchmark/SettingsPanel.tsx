// SPDX-FileCopyrightText: Copyright (c) 2026 Jason Cameron
// SPDX-License-Identifier: Apache-2.0

import {
    Button,
    Checkbox,
    Flex,
    SegmentedControl,
    Stack,
    Text
} from '@nvidia/foundations-react-core'
import {
    BENCHMARK_ANSWER_TOKENS,
    BENCHMARK_LOADS,
    STANDARD_BENCHMARK,
    type BenchmarkSettings
} from '@/shared/types/benchmark'
import { isStandardBenchmark } from '@/ui/utils/benchmark-settings-storage'

const ANSWER_ITEMS = BENCHMARK_ANSWER_TOKENS.map(tokens => ({
    value: tokens.toString(),
    children: tokens.toString()
}))

/** Chooses how hard the benchmark pushes and how long the answers are. */
export function SettingsPanel({
    settings,
    onChange
}: {
    settings: BenchmarkSettings
    onChange: (settings: BenchmarkSettings) => void
}) {
    return (
        <Stack gap="3">
            <Flex wrap="wrap" className="gap-x-10 gap-y-3">
                <Stack gap="2" role="group" aria-label="Requests at once">
                    <Text kind="body/semibold/sm">Requests at once</Text>
                    <Flex wrap="wrap" align="center" className="gap-x-5 gap-y-2">
                        {BENCHMARK_LOADS.map(load => (
                            <Checkbox
                                key={load}
                                checked={settings.loads.includes(load)}
                                onCheckedChange={checked =>
                                    onChange({
                                        ...settings,
                                        loads: BENCHMARK_LOADS.filter(other =>
                                            other === load
                                                ? checked === true
                                                : settings.loads.includes(other)
                                        )
                                    })
                                }
                                slotLabel={load.toString()}
                            />
                        ))}
                    </Flex>
                </Stack>
                <Stack gap="2">
                    <Text kind="body/semibold/sm">Answer length (tokens)</Text>
                    <SegmentedControl
                        aria-label="Answer length in tokens"
                        size="small"
                        items={ANSWER_ITEMS}
                        value={settings.answerTokens.toString()}
                        onValueChange={value => {
                            const answerTokens = BENCHMARK_ANSWER_TOKENS.find(
                                tokens => tokens.toString() === value
                            )
                            if (answerTokens) onChange({ ...settings, answerTokens })
                        }}
                    />
                </Stack>
            </Flex>
            <Flex align="center" wrap="wrap" gap="3">
                <Text kind="body/regular/sm" className="text-subtle-color">
                    More requests and longer answers take longer. Runs are compared only with runs
                    of the same answer length.
                </Text>
                {!isStandardBenchmark(settings) && (
                    <Button
                        kind="tertiary"
                        size="small"
                        onClick={() => onChange(STANDARD_BENCHMARK)}
                    >
                        Reset to standard
                    </Button>
                )}
            </Flex>
        </Stack>
    )
}
