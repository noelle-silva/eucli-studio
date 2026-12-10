import { describe, expect, it } from 'vitest'
import fc from 'fast-check'
import type { Arbitrary } from 'fast-check'
import { normalizeTimeMs } from '../core/utils'
import { chatListAnchorAt } from './chatListAnchor'
import { sortChatListItemsForDisplay } from './chatListOrdering'
import { normalizeBranchId, normalizeBranchName, normalizeChatBranching } from './branching'
import {
  BRANCH_TREE_DIR_OPTIONS,
  BRANCH_TREE_MODAL_HOTKEY_MAX_LENGTH,
  BRANCH_TREE_VIEW_OPTIONS,
  normalizeBranchTreeSettings,
} from './branchTree'
import { formatCacheRate, normalizeCacheRate } from './cacheRate'
import { chatNavigationFromOrderedChats } from './chatNavigation'

// 属性测试的唯一事实源：默认固定种子 + 固定 100 次运行，任何失败都能原样复现。
// 需要新种子时通过 PROPERTY_SEED 覆盖，非法值立即失败，不做静默回落。
const DEFAULT_SEED = 20261210
const NUM_RUNS = 100
const MAX_TIME_MS = 2147483647

function readPropertySeed(): number {
  const raw = String(process.env.PROPERTY_SEED ?? '').trim()
  if (!raw) return DEFAULT_SEED
  const seed = Number(raw)
  if (!Number.isSafeInteger(seed)) {
    throw new Error(`PROPERTY_SEED 必须是安全整数，收到：${raw}`)
  }
  return seed
}

const PROPERTY_SEED = readPropertySeed()
const PROPERTY_OPTIONS = { seed: PROPERTY_SEED, numRuns: NUM_RUNS } as const

// ---------------------------------------------------------------------------
// 通用工具：确定性洗牌（只由生成器给出的种子驱动，不读时钟）
// ---------------------------------------------------------------------------

function mulberry32(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let value = state
    value = Math.imul(value ^ (value >>> 15), value | 1)
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61)
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296
  }
}

function shuffledWithSeed<T>(values: readonly T[], seed: number): T[] {
  const random = mulberry32(seed)
  const result = values.slice()
  for (let index = result.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(random() * (index + 1))
    const current = result[index]
    result[index] = result[swapIndex]
    result[swapIndex] = current
  }
  return result
}

// ---------------------------------------------------------------------------
// 1. chatListOrdering.sortChatListItemsForDisplay
// ---------------------------------------------------------------------------

type ChatListItem = {
  id: string
  createdAt: number
  updatedAt: number
  listAnchorAt: number
  lastMessageAt: number
}

// 排序最终以 id.localeCompare 兜底，因此 id 限定为 ASCII 字母数字：
// 保证不同 id 的排序键不会在区域设置层面相等，置换不变性才有确定含义。
const chatIdArb = fc.stringMatching(/^[a-z0-9]{1,12}$/)

const chatItemArb: Arbitrary<ChatListItem> = fc.record({
  id: chatIdArb,
  createdAt: fc.nat({ max: MAX_TIME_MS }),
  updatedAt: fc.nat({ max: MAX_TIME_MS }),
  listAnchorAt: fc.nat({ max: MAX_TIME_MS }),
  lastMessageAt: fc.nat({ max: MAX_TIME_MS }),
})

const chatItemsArb = fc.uniqueArray(chatItemArb, { selector: (item) => item.id, maxLength: 20 })

function chatIdsOf(items: readonly ChatListItem[]): string[] {
  return items.map((item) => item.id)
}

function assertAdjacentTotalOrder(items: readonly ChatListItem[]): void {
  const sorted = sortChatListItemsForDisplay([...items])
  for (let index = 0; index + 1 < sorted.length; index += 1) {
    const left = sorted[index]
    const right = sorted[index + 1]
    const leftAnchor = chatListAnchorAt(left)
    const rightAnchor = chatListAnchorAt(right)
    if (leftAnchor !== rightAnchor) {
      expect(leftAnchor).toBeGreaterThan(rightAnchor)
      continue
    }
    const leftCreatedAt = normalizeTimeMs(left.createdAt, 0)
    const rightCreatedAt = normalizeTimeMs(right.createdAt, 0)
    if (leftCreatedAt !== rightCreatedAt) {
      expect(leftCreatedAt).toBeGreaterThan(rightCreatedAt)
      continue
    }
    expect(left.id.localeCompare(right.id)).toBeLessThanOrEqual(0)
  }
}

describe('chatListOrdering 属性不变量', () => {
  it('置换不变、排序幂等、相邻全序且事件锚点主导位置', () => {
    fc.assert(
      fc.property(
        chatItemsArb,
        fc.integer({ min: 0, max: MAX_TIME_MS }),
        fc.array(fc.tuple(fc.nat({ max: MAX_TIME_MS }), fc.nat({ max: MAX_TIME_MS })), {
          minLength: 1,
          maxLength: 20,
        }),
        (items, shuffleSeed, metaRewrites) => {
          const once = sortChatListItemsForDisplay(items)
          const twice = sortChatListItemsForDisplay(once)
          expect(chatIdsOf(twice)).toEqual(chatIdsOf(once))

          const shuffled = shuffledWithSeed(items, shuffleSeed)
          expect(chatIdsOf(sortChatListItemsForDisplay(shuffled))).toEqual(chatIdsOf(once))

          assertAdjacentTotalOrder(items)

          // 事件锚点存在时，meta 上的 updatedAt / lastMessageAt 只是过时快照，
          // 任意改写都不得移动会话位置。
          const eventAnchors = new Map(items.map((item, index) => [item.id, (index * 101 + 7) % 997]))
          const anchoredOnce = sortChatListItemsForDisplay(items, eventAnchors)
          const rewritten = items.map((item, index) => {
            const [updatedAt, lastMessageAt] = metaRewrites[index % metaRewrites.length]
            return { ...item, updatedAt, lastMessageAt }
          })
          expect(chatIdsOf(sortChatListItemsForDisplay(rewritten, eventAnchors))).toEqual(chatIdsOf(anchoredOnce))
        },
      ),
      PROPERTY_OPTIONS,
    )
  })
})

// ---------------------------------------------------------------------------
// 2. branching.normalizeBranchId / normalizeBranchName / normalizeChatBranching
// ---------------------------------------------------------------------------

const branchScalarArb = fc.oneof(
  fc.string({ maxLength: 80 }),
  fc.string({ unit: 'binary', maxLength: 80 }),
  fc.integer(),
  fc.constant(null),
  fc.constant(undefined),
)

// 时间戳允许一切真实脏值：归一化必须把它们收敛为有限数字，
// 既不能把 NaN / ±Infinity / 对象之类的非数字泄露到输出，也不能破坏二次归一化幂等。
const branchTimeArb = fc.oneof(
  fc.integer({ min: -1000, max: MAX_TIME_MS }),
  fc.constant(0),
  fc.constant(undefined),
  fc.constant('abc'),
  fc.constant(''),
  fc.constant('  '),
  fc.constant(Number.NaN),
  fc.constant(Number.POSITIVE_INFINITY),
  fc.constant(Number.NEGATIVE_INFINITY),
  fc.constant(true),
  fc.constant(false),
  fc.constant(null),
  fc.constant({}),
  fc.constant([]),
  fc.stringMatching(/^-?\d{1,10}$/),
)

const branchRecordArb = fc.record({
  id: branchScalarArb,
  name: branchScalarArb,
  headMid: branchScalarArb,
  forkFromMid: branchScalarArb,
  createdAt: branchTimeArb,
  updatedAt: branchTimeArb,
})

const rawBranchingArb = fc.oneof(
  fc.record({
    schemaVersion: fc.oneof(fc.constant(1), fc.constant(0), fc.constant(2), fc.string({ maxLength: 4 })),
    activeBranchId: branchScalarArb,
    branches: fc.array(branchRecordArb, { maxLength: 220 }),
  }),
  fc.anything(),
)

// 满载 / 超载分支：ID 由下标确定性生成以保证唯一，时间戳取脏值；
// 活动分支位置显式覆盖「不在列表中」与「位于上限之后」两种截断场景。
const denseBranchCountArb = fc.oneof(fc.constant(200), fc.integer({ min: 201, max: 220 }))

const denseBranchTraitArb = fc.record({
  name: fc.oneof(fc.string({ maxLength: 40 }), fc.constant('')),
  headMid: fc.oneof(fc.string({ maxLength: 40 }), fc.constant('')),
  createdAt: branchTimeArb,
  updatedAt: branchTimeArb,
})

const denseRawBranchingArb = denseBranchCountArb.chain((count) =>
  fc
    .tuple(
      fc.array(denseBranchTraitArb, { minLength: count, maxLength: count }),
      fc.oneof(
        fc.constant('absent' as const),
        fc.constant('last' as const),
        fc.nat({ max: count - 1 }).map((pick) => ({ pick })),
      ),
    )
    .map(([traits, placement]) => {
      const branches = traits.map((trait, index) => ({
        id: `dense-${index}`,
        name: trait.name,
        headMid: trait.headMid,
        forkFromMid: '',
        createdAt: trait.createdAt,
        updatedAt: trait.updatedAt,
      }))
      const activeBranchId =
        placement === 'absent'
          ? 'active-absent'
          : placement === 'last'
            ? branches[count - 1].id
            : branches[placement.pick].id
      return { schemaVersion: 1, activeBranchId, branches }
    }),
)

const branchStringArb = fc.oneof(
  fc.string({ maxLength: 120 }),
  fc.string({ unit: 'binary', minLength: 61, maxLength: 120 }),
)

function assertNormalizeBranchScalarInvariants(input: string): void {
  const branchId = normalizeBranchId(input)
  expect(branchId.length).toBeGreaterThan(0)
  expect(branchId.length).toBeLessThanOrEqual(60)
  expect(branchId).toMatch(/^[a-zA-Z0-9._-]+$/)
  expect(normalizeBranchId(branchId)).toBe(branchId)

  const branchName = normalizeBranchName(input)
  expect(branchName.length).toBeGreaterThan(0)
  expect(branchName.length).toBeLessThanOrEqual(60)
  expect(branchName).not.toMatch(/\s{2,}/)
  expect(normalizeBranchName(branchName)).toBe(branchName)
}

function assertBranchingNormalizeInvariants(raw: unknown): void {
  const branching = normalizeChatBranching(raw as any, 'fallback-head', 1000, 2000)
  const branchIds = branching.branches.map((branch: any) => String(branch?.id || ''))

  expect(branching.branches.length).toBeGreaterThanOrEqual(1)
  expect(branching.branches.length).toBeLessThanOrEqual(200)
  expect(new Set(branchIds).size).toBe(branchIds.length)
  expect(branchIds).toContain(branching.activeBranchId)
  for (const branch of branching.branches) {
    expect(typeof branch.createdAt).toBe('number')
    expect(Number.isFinite(branch.createdAt)).toBe(true)
    expect(typeof branch.updatedAt).toBe('number')
    expect(Number.isFinite(branch.updatedAt)).toBe(true)
  }
  expect(normalizeChatBranching(branching, 'fallback-head', 1000, 2000)).toEqual(branching)
}

describe('branching 属性不变量', () => {
  it('规范化幂等、字符封闭且分支结构自洽', () => {
    fc.assert(
      fc.property(rawBranchingArb, branchStringArb, branchStringArb, (raw, idInput, nameInput) => {
        assertNormalizeBranchScalarInvariants(idInput)
        assertNormalizeBranchScalarInvariants(nameInput)
        assertBranchingNormalizeInvariants(raw)
      }),
      PROPERTY_OPTIONS,
    )
  })

  it('满载与超载分支截断保留活动分支且时间戳恒有限', () => {
    fc.assert(
      fc.property(denseRawBranchingArb, (raw) => {
        assertBranchingNormalizeInvariants(raw)
      }),
      PROPERTY_OPTIONS,
    )
  })
})

// ---------------------------------------------------------------------------
// 3. branchTree.normalizeBranchTreeSettings
// ---------------------------------------------------------------------------

const branchTreeFieldArb = fc.oneof(
  fc.anything(),
  fc.string({ maxLength: 200 }),
  fc.string({ unit: 'binary', maxLength: 200 }),
  fc.integer(),
  fc.constant(null),
)

const branchTreeRawArb = fc.oneof(
  fc.anything(),
  fc.record({
    dir: branchTreeFieldArb,
    view: branchTreeFieldArb,
    followSelected: fc.oneof(
      fc.boolean(),
      fc.integer(),
      fc.string({ maxLength: 4 }),
      fc.constant(null),
      fc.constant(undefined),
    ),
    modalHotkey: fc.oneof(
      fc.string({ maxLength: 200 }),
      fc.string({ unit: 'binary', maxLength: 200 }),
      fc.integer(),
      fc.constant(null),
      fc.constant(undefined),
    ),
  }),
)

describe('branchTree 属性不变量', () => {
  it('外观设置封闭在合法值域内且二次归一化深等', () => {
    fc.assert(
      fc.property(branchTreeRawArb, (raw) => {
        const settings = normalizeBranchTreeSettings(raw)
        expect(BRANCH_TREE_DIR_OPTIONS).toContain(settings.dir)
        expect(BRANCH_TREE_VIEW_OPTIONS).toContain(settings.view)
        expect(typeof settings.followSelected).toBe('boolean')
        expect(settings.modalHotkey.length).toBeLessThanOrEqual(BRANCH_TREE_MODAL_HOTKEY_MAX_LENGTH)
        expect(normalizeBranchTreeSettings(settings)).toEqual(settings)
      }),
      PROPERTY_OPTIONS,
    )
  })
})

// ---------------------------------------------------------------------------
// 4. cacheRate.normalizeCacheRate / formatCacheRate
// ---------------------------------------------------------------------------

const legalCacheRateArb = fc.oneof(
  fc.double({ min: 0, max: 1, noNaN: true, noDefaultInfinity: true }),
  fc.constantFrom(0, 1),
)

const illegalCacheRateArb = fc.oneof(
  fc.double({ min: -1000, max: -Number.MIN_VALUE, noNaN: true, noDefaultInfinity: true }),
  fc.double({ min: 1 + Number.EPSILON, max: 1000, noNaN: true, noDefaultInfinity: true }),
  fc.constant(Number.NaN),
  fc.constant(Number.POSITIVE_INFINITY),
  fc.constant(Number.NEGATIVE_INFINITY),
  fc.string(),
  fc.boolean(),
  fc.constant(null),
  fc.constant(undefined),
  fc.array(fc.integer()),
  fc.object(),
)

const formatCacheRateAny = formatCacheRate as (value: unknown) => string

describe('cacheRate 属性不变量', () => {
  it('合法区间恒等且格式封闭，越域与非数安全归为未知', () => {
    fc.assert(
      fc.property(legalCacheRateArb, illegalCacheRateArb, (legal, illegal) => {
        expect(normalizeCacheRate(legal)).toBe(legal)
        expect(formatCacheRate(legal)).toMatch(/^(100|\d{1,2}(\.\d)?)%$/)

        expect(normalizeCacheRate(illegal)).toBeNull()
        expect(formatCacheRateAny(illegal)).toBe('?')
      }),
      PROPERTY_OPTIONS,
    )
  })
})

// ---------------------------------------------------------------------------
// 5. chatNavigation.chatNavigationFromOrderedChats
// ---------------------------------------------------------------------------

const navigationChatIdArb = fc.stringMatching(/^[a-z0-9]{1,10}$/)
const navigationChatsArb = fc.uniqueArray(
  fc.record({ id: navigationChatIdArb }),
  { selector: (chat) => chat.id, maxLength: 20 },
)

describe('chatNavigation 属性不变量', () => {
  it('相邻导航对称、无自环且首末端点稳定', () => {
    fc.assert(
      fc.property(navigationChatsArb, (orderedChats) => {
        const ids = orderedChats.map((chat) => chat.id)
        if (!ids.length) {
          const empty = chatNavigationFromOrderedChats({ orderedChats, activeChatId: '' })
          expect(empty.olderId).toBe('')
          expect(empty.newerId).toBe('')
          expect(empty.lockedReason).not.toBe('')
          return
        }

        for (const activeChatId of ids) {
          const navigation = chatNavigationFromOrderedChats({ orderedChats, activeChatId })
          expect(navigation.olderId).not.toBe(activeChatId)
          expect(navigation.newerId).not.toBe(activeChatId)

          if (navigation.olderId) {
            const back = chatNavigationFromOrderedChats({ orderedChats, activeChatId: navigation.olderId })
            expect(back.newerId).toBe(activeChatId)
          }
          if (navigation.newerId) {
            const forward = chatNavigationFromOrderedChats({ orderedChats, activeChatId: navigation.newerId })
            expect(forward.olderId).toBe(activeChatId)
          }
        }

        const first = chatNavigationFromOrderedChats({ orderedChats, activeChatId: ids[0] })
        expect(first.newerId).toBe('')
        const last = chatNavigationFromOrderedChats({ orderedChats, activeChatId: ids[ids.length - 1] })
        expect(last.olderId).toBe('')
      }),
      PROPERTY_OPTIONS,
    )
  })
})
