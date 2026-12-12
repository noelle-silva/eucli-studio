import { describe, expect, it } from 'vitest'
import type { PersistentPort } from './accessSettings'
import {
  DEFAULT_RELAY_ENTRYPOINT_ID,
  buildRelayEndpoints,
  buildRelayEndpointsFromOrigin,
  buildRelayOrigin,
  deriveExposedRelayModels,
  deriveRelayEntrypoints,
  formatRelayExpirationInput,
  isRelayKeyExpired,
  normalizeRelayBaseOrigin,
  normalizeRelayKeyCreated,
  normalizeRelayKeyView,
  parseRelayExpirationInput,
  relayKeyStatus,
  relayKeyStatusLabel,
  runningRelayPorts,
  selectDefaultRelayEntrypoint,
  selectDefaultRelayPort,
} from './apiRelaySettings'

const NOW_MS = Date.parse('2026-06-01T00:00:00.000Z')

function makePort(overrides: Partial<PersistentPort> = {}): PersistentPort {
  return {
    id: 'port-1',
    name: '开发端口',
    port: 8765,
    desiredState: 'enabled',
    actualState: 'running',
    createdAt: '2026-01-01T00:00:00Z',
    ...overrides,
  }
}

describe('中转 Key 视图归一化', () => {
  it('完整字段原样保留并去除首尾空白', () => {
    expect(
      normalizeRelayKeyView({
        id: ' relay-key-1 ',
        name: ' 开发机 ',
        enabled: true,
        expiresAt: ' 2026-12-31T00:00:00Z ',
        createdAt: '2026-01-01T00:00:00Z',
        lastUsedAt: '2026-06-01T00:00:00Z',
      }),
    ).toEqual({
      id: 'relay-key-1',
      name: '开发机',
      enabled: true,
      expiresAt: '2026-12-31T00:00:00Z',
      createdAt: '2026-01-01T00:00:00Z',
      lastUsedAt: '2026-06-01T00:00:00Z',
    })
  })

  it('非对象、缺字段与脏值安全回落', () => {
    const fallback = {
      id: '',
      name: '',
      enabled: false,
      expiresAt: null,
      createdAt: '',
      lastUsedAt: null,
    }
    for (const dirty of [null, undefined, 42, 'oops', [], ['x'], { enabled: 'true' }]) {
      expect(normalizeRelayKeyView(dirty)).toEqual(fallback)
    }
    expect(
      normalizeRelayKeyView({ enabled: 1, expiresAt: '', lastUsedAt: '   ' }),
    ).toEqual(fallback)
  })

  it('数值字段按文本归一化', () => {
    expect(normalizeRelayKeyView({ id: 7, name: 8 }).id).toBe('7')
    expect(normalizeRelayKeyView({ id: 7, name: 8 }).name).toBe('8')
  })
})

describe('中转 Key 创建结果归一化', () => {
  it('完整字段原样保留', () => {
    expect(
      normalizeRelayKeyCreated({
        id: ' relay-key-2 ',
        name: ' 自动化 ',
        plainKey: 'ebr_test_mock_key_001',
        expiresAt: '2026-12-31T00:00:00Z',
        createdAt: '2026-06-01T00:00:00Z',
      }),
    ).toEqual({
      id: 'relay-key-2',
      name: '自动化',
      plainKey: 'ebr_test_mock_key_001',
      expiresAt: '2026-12-31T00:00:00Z',
      createdAt: '2026-06-01T00:00:00Z',
    })
  })

  it('非对象与空过期时间安全归一', () => {
    const fallback = { id: '', name: '', plainKey: '', expiresAt: null, createdAt: '' }
    for (const dirty of [null, undefined, 0, 'oops', [], { expiresAt: '  ' }]) {
      expect(normalizeRelayKeyCreated(dirty)).toEqual(fallback)
    }
  })
})

describe('中转 Key 过期状态', () => {
  it('无过期时间视为永不过期', () => {
    expect(isRelayKeyExpired({ expiresAt: null }, NOW_MS)).toBe(false)
  })

  it('未来时间未过期、过去时间已过期', () => {
    expect(isRelayKeyExpired({ expiresAt: '2026-06-01T00:00:00.001Z' }, NOW_MS)).toBe(false)
    expect(isRelayKeyExpired({ expiresAt: '2026-05-31T23:59:59.999Z' }, NOW_MS)).toBe(true)
  })

  it('到期时刻本身视为已过期', () => {
    expect(isRelayKeyExpired({ expiresAt: '2026-06-01T00:00:00.000Z' }, NOW_MS)).toBe(true)
  })

  it('无法解析的时间按已过期处理', () => {
    expect(isRelayKeyExpired({ expiresAt: 'not-a-date' }, NOW_MS)).toBe(true)
    expect(isRelayKeyExpired({ expiresAt: '' }, NOW_MS)).toBe(true)
  })

  it('省略 nowMs 时以当前时间判断', () => {
    expect(isRelayKeyExpired({ expiresAt: '2999-01-01T00:00:00.000Z' })).toBe(false)
    expect(isRelayKeyExpired({ expiresAt: '2000-01-01T00:00:00.000Z' })).toBe(true)
  })
})

describe('中转 Key 状态与文案', () => {
  it('启用且未过期 -> active / 已启用', () => {
    const key = { enabled: true, expiresAt: '2999-01-01T00:00:00.000Z' }
    expect(relayKeyStatus(key, NOW_MS)).toBe('active')
    expect(relayKeyStatusLabel(key, NOW_MS)).toBe('已启用')
  })

  it('启用但已过期 -> expired / 已过期', () => {
    const key = { enabled: true, expiresAt: '2026-01-01T00:00:00.000Z' }
    expect(relayKeyStatus(key, NOW_MS)).toBe('expired')
    expect(relayKeyStatusLabel(key, NOW_MS)).toBe('已过期')
  })

  it('停用优先于过期 -> disabled / 已停用', () => {
    expect(relayKeyStatus({ enabled: false, expiresAt: null }, NOW_MS)).toBe('disabled')
    expect(relayKeyStatus({ enabled: false, expiresAt: '2026-01-01T00:00:00.000Z' }, NOW_MS)).toBe('disabled')
    expect(relayKeyStatusLabel({ enabled: false, expiresAt: '2026-01-01T00:00:00.000Z' }, NOW_MS)).toBe('已停用')
  })

  it('无过期时间且启用 -> 永不过期', () => {
    const key = { enabled: true, expiresAt: null }
    expect(relayKeyStatus(key, NOW_MS)).toBe('active')
    expect(relayKeyStatusLabel(key, NOW_MS)).toBe('已启用')
  })
})

describe('长期端口选取', () => {
  it('空列表与无运行端口返回空', () => {
    expect(runningRelayPorts([])).toEqual([])
    expect(selectDefaultRelayPort([])).toBeNull()
    const idle = [
      makePort({ id: 'stopped', actualState: 'stopped' }),
      makePort({ id: 'failed', actualState: 'failed' }),
    ]
    expect(runningRelayPorts(idle)).toEqual([])
    expect(selectDefaultRelayPort(idle)).toBeNull()
  })

  it('只保留运行中且端口号合法的长期端口', () => {
    const ports = [
      makePort({ id: 'min', port: 1 }),
      makePort({ id: 'max', port: 65535 }),
      makePort({ id: 'zero', port: 0 }),
      makePort({ id: 'too-big', port: 65536 }),
      makePort({ id: 'fraction', port: 80.5 }),
      makePort({ id: 'nan', port: Number.NaN }),
      makePort({ id: 'stopped', actualState: 'stopped' }),
      makePort({ id: 'failed', actualState: 'failed' }),
    ]
    expect(runningRelayPorts(ports).map((port) => port.id)).toEqual(['min', 'max'])
  })

  it('选中端口命中时返回选中项，失配时回退第 1 项', () => {
    const ports = [
      makePort({ id: 'port-a', port: 8765 }),
      makePort({ id: 'port-b', port: 8766 }),
      makePort({ id: 'port-c', port: 8767 }),
    ]
    expect(selectDefaultRelayPort(ports, 'port-b')?.id).toBe('port-b')
    expect(selectDefaultRelayPort(ports, ' port-c ')?.id).toBe('port-c')
    expect(selectDefaultRelayPort(ports, 'ghost')?.id).toBe('port-a')
    expect(selectDefaultRelayPort(ports, '')?.id).toBe('port-a')
    expect(selectDefaultRelayPort(ports)?.id).toBe('port-a')
  })

  it('选中项属于非运行端口时回退第 1 个运行端口', () => {
    const ports = [
      makePort({ id: 'port-a', port: 8765 }),
      makePort({ id: 'port-stopped', port: 8766, actualState: 'stopped' }),
    ]
    expect(selectDefaultRelayPort(ports, 'port-stopped')?.id).toBe('port-a')
  })
})

describe('协议 Base URL 构造', () => {
  it('沿用输入地址的协议与主机名，并替换为指定长期端口', () => {
    expect(buildRelayOrigin('http://127.0.0.1:8765', 9000)).toBe('http://127.0.0.1:9000')
    expect(buildRelayOrigin('https://box.local:9000', 8765)).toBe('https://box.local:8765')
    expect(buildRelayOrigin('  https://box.local:9000/base  ', 8765)).toBe('https://box.local:8765')
  })

  it('IPv6 主机名保留单层方括号', () => {
    expect(buildRelayOrigin('http://[::1]:8765', 9001)).toBe('http://[::1]:9001')
    expect(buildRelayOrigin('https://[2001:db8::1]:9000', 8765)).toBe('https://[2001:db8::1]:8765')
  })

  it('空值与非法地址回退本机回环地址', () => {
    expect(buildRelayOrigin('', 8765)).toBe('http://127.0.0.1:8765')
    expect(buildRelayOrigin(undefined, 8765)).toBe('http://127.0.0.1:8765')
    expect(buildRelayOrigin('   ', 8765)).toBe('http://127.0.0.1:8765')
    expect(buildRelayOrigin('not a url', 8765)).toBe('http://127.0.0.1:8765')
  })

  it('OpenAI 以 /v1 为 Base URL，Anthropic 为根地址并提示 /v1/messages', () => {
    expect(buildRelayEndpoints(undefined, { port: 8765 })).toEqual([
      {
        protocol: 'openai',
        label: 'OpenAI 兼容（Chat Completions）',
        baseUrl: 'http://127.0.0.1:8765/v1',
        endpointHint: 'http://127.0.0.1:8765/v1/chat/completions',
        modelsEndpoint: 'http://127.0.0.1:8765/v1/models',
        authHeaderHint: 'Authorization: Bearer <中转 Key>',
      },
      {
        protocol: 'anthropic',
        label: 'Anthropic Messages',
        baseUrl: 'http://127.0.0.1:8765',
        endpointHint: 'http://127.0.0.1:8765/v1/messages',
        modelsEndpoint: 'http://127.0.0.1:8765/v1/models',
        authHeaderHint: 'x-api-key: <中转 Key> 或 Authorization: Bearer <中转 Key>',
      },
    ])
  })

  it('https 域名下两类端点前缀一致', () => {
    const endpoints = buildRelayEndpoints('https://box.local:9000', { port: 8766 })
    expect(endpoints).toHaveLength(2)
    expect(endpoints.map((endpoint) => endpoint.protocol)).toEqual(['openai', 'anthropic'])
    expect(endpoints[0]).toMatchObject({
      baseUrl: 'https://box.local:8766/v1',
      endpointHint: 'https://box.local:8766/v1/chat/completions',
      modelsEndpoint: 'https://box.local:8766/v1/models',
    })
    expect(endpoints[1]).toMatchObject({
      baseUrl: 'https://box.local:8766',
      endpointHint: 'https://box.local:8766/v1/messages',
      modelsEndpoint: 'https://box.local:8766/v1/models',
    })
  })

  it('normalizeRelayBaseOrigin 归一化 http/https 地址并过滤非法输入', () => {
    expect(normalizeRelayBaseOrigin('http://127.0.0.1:8765/')).toBe('http://127.0.0.1:8765')
    expect(normalizeRelayBaseOrigin('  https://box.local:9000/api/release  ')).toBe('https://box.local:9000')
    expect(normalizeRelayBaseOrigin('ftp://127.0.0.1:8765')).toBeNull()
    expect(normalizeRelayBaseOrigin('')).toBeNull()
    expect(normalizeRelayBaseOrigin('not-a-url')).toBeNull()
  })

  it('deriveRelayEntrypoints 在无长期端口时复用默认网关入口，并支持与长期端口并列与同源去重', () => {
    const onlyDefault = deriveRelayEntrypoints('http://127.0.0.1:8765', [])
    expect(onlyDefault).toEqual([
      {
        id: DEFAULT_RELAY_ENTRYPOINT_ID,
        kind: 'default',
        name: '本机默认入口',
        label: '本机默认入口 :8765',
        origin: 'http://127.0.0.1:8765',
        port: 8765,
        loopback: true,
      },
    ])

    const mixed = deriveRelayEntrypoints('http://127.0.0.1:8765', [
      makePort({ id: 'p-lan', name: '局域网口', port: 18080 }),
      makePort({ id: 'p-off', name: '停用口', port: 19090, actualState: 'stopped' }),
    ])
    expect(mixed.map((e) => ({ id: e.id, kind: e.kind, label: e.label, origin: e.origin }))).toEqual([
      { id: 'default', kind: 'default', label: '本机默认入口 :8765', origin: 'http://127.0.0.1:8765' },
      { id: 'p-lan', kind: 'persistent', label: '局域网口 :18080', origin: 'http://127.0.0.1:18080' },
    ])
    expect(selectDefaultRelayEntrypoint(mixed)?.id).toBe('default')
    expect(selectDefaultRelayEntrypoint(mixed, 'p-lan')?.id).toBe('p-lan')
    expect(selectDefaultRelayEntrypoint(mixed, 'unknown')?.id).toBe('default')

    // 若当前连接地址与运行中长期端口同源，去重保留长期端口项
    const deduped = deriveRelayEntrypoints('http://192.168.1.10:18080', [
      makePort({ id: 'p-lan', name: '局域网口', port: 18080 }),
    ])
    expect(deduped).toHaveLength(1)
    expect(deduped[0].id).toBe('p-lan')
    expect(deduped[0].origin).toBe('http://192.168.1.10:18080')

    // 无 eucliBoxUrl 且无长期端口时返回空
    expect(deriveRelayEntrypoints('', [])).toEqual([])
    expect(selectDefaultRelayEntrypoint([])).toBeNull()

    // buildRelayEndpointsFromOrigin 去除尾部斜杠
    expect(buildRelayEndpointsFromOrigin('http://127.0.0.1:8765/')[0].baseUrl).toBe('http://127.0.0.1:8765/v1')
  })
})

describe('暴露模型 ID 派生', () => {
  it('模型组在前、供应商在后，并保留含 / 与 : 的模型 ID', () => {
    const modelGroups = [
      {
        name: ' 主力组 ',
        models: [
          { id: ' gpt-5.1 ', members: [{ providerId: 'provider-1' }] },
          { id: 'vendor/model:v2', members: [{}] },
        ],
      },
    ]
    const providers = [
      {
        name: ' 供应商甲 ',
        registeredModels: [
          { id: 'claude-opus-x', sourceModelId: ' upstream-a ' },
          { id: 'opaque/model:tag', sourceModelId: 'upstream-b' },
        ],
      },
    ]
    expect(deriveExposedRelayModels(modelGroups, providers)).toEqual([
      { id: 'group/主力组/gpt-5.1', kind: 'group', ownerLabel: '主力组', modelLabel: 'gpt-5.1' },
      { id: 'group/主力组/vendor/model:v2', kind: 'group', ownerLabel: '主力组', modelLabel: 'vendor/model:v2' },
      { id: 'provider/供应商甲/claude-opus-x', kind: 'provider', ownerLabel: '供应商甲', modelLabel: 'claude-opus-x' },
      { id: 'provider/供应商甲/opaque/model:tag', kind: 'provider', ownerLabel: '供应商甲', modelLabel: 'opaque/model:tag' },
    ])
  })

  it('跳过空名称组、空成员模型、空模型 ID 与非法 models', () => {
    const modelGroups = [
      { name: '  ', models: [{ id: 'hidden', members: [{}] }] },
      { name: '空组', models: [] },
      { name: '非法组', models: 'nope' },
      {
        name: '正常组',
        models: [
          { id: 'visible', members: [{}] },
          { id: 'no-members', members: [] },
          { id: 'members-not-array', members: null },
          { id: '   ', members: [{}] },
        ],
      },
      null,
    ]
    expect(deriveExposedRelayModels(modelGroups, [])).toEqual([
      { id: 'group/正常组/visible', kind: 'group', ownerLabel: '正常组', modelLabel: 'visible' },
    ])
  })

  it('跳过缺少 sourceModelId 的未完整登记模型', () => {
    const providers = [
      {
        name: '供应商乙',
        registeredModels: [
          { id: 'complete', sourceModelId: 'source-1' },
          { id: 'missing-source', sourceModelId: '   ' },
          { id: 'no-source-field' },
          { id: '', sourceModelId: 'source-2' },
        ],
      },
      { name: '  ', registeredModels: [{ id: 'hidden', sourceModelId: 'source-3' }] },
      { name: '缺少登记', registeredModels: null },
      null,
    ]
    expect(deriveExposedRelayModels([], providers)).toEqual([
      { id: 'provider/供应商乙/complete', kind: 'provider', ownerLabel: '供应商乙', modelLabel: 'complete' },
    ])
  })

  it('容忍非法顶层输入与缺字段，不抛异常', () => {
    expect(deriveExposedRelayModels(null as any, undefined as any)).toEqual([])
    expect(deriveExposedRelayModels('nope' as any, 42 as any)).toEqual([])
    expect(deriveExposedRelayModels([7, 'x', null], [{}, null])).toEqual([])
  })
})

describe('有效期表单转换', () => {
  it('ISO 时间转为本地 datetime-local 分钟值', () => {
    const local = new Date(2026, 11, 12, 8, 30)
    expect(formatRelayExpirationInput(local.toISOString())).toBe('2026-12-12T08:30')
  })

  it('格式化为空值或非法值时返回空串', () => {
    for (const value of [null, undefined, '', '   ', 'not-a-date']) {
      expect(formatRelayExpirationInput(value)).toBe('')
    }
  })

  it('本地 datetime-local 值解析为 UTC ISO 字符串', () => {
    expect(parseRelayExpirationInput('2026-12-12T08:30')).toBe(
      new Date(2026, 11, 12, 8, 30).toISOString(),
    )
  })

  it('解析空值或非法时间返回 null', () => {
    for (const value of [
      null,
      undefined,
      '',
      '   ',
      'not-a-date',
      '2026-01-01',
      '2026-13-01T10:00',
      '2026-02-30T10:00',
      '2026-1-2T3:04',
    ]) {
      expect(parseRelayExpirationInput(value)).toBeNull()
    }
  })

  it('分钟精度往返一致', () => {
    for (const value of ['2026-01-05T00:05', '2026-06-30T12:00', '2026-12-12T23:59']) {
      const iso = parseRelayExpirationInput(value)
      expect(iso).not.toBeNull()
      expect(formatRelayExpirationInput(iso)).toBe(value)
    }
  })

  it('秒级输入可解析并归一到分钟展示', () => {
    const iso = parseRelayExpirationInput('2026-12-12T08:30:45')
    expect(iso).toBe(new Date(2026, 11, 12, 8, 30, 45).toISOString())
    expect(formatRelayExpirationInput(iso)).toBe('2026-12-12T08:30')
  })
})
