// ruleEngine.test.ts — P0-2：条件求值器 / L2 闭包 / L3 评分 / ACT 激活的回归测试
// 来源：外部评估 #1（零测试）+ 引擎注释自述的历史语义漂移（ACT-008 `* 1.2` 被吞、
// 引号内连字符被切分）。这些用例就是「语义漂移回归钉」——重构时任何一条变红即拦截。
import { describe, it, expect, vi } from 'vitest'
import {
  evaluateExpression,
  evaluateActRules,
  computeL2Closure,
  computeL3Scores,
  type Profile,
} from './ruleEngine'

const base: Profile = {
  domain: 'digital',
  task: { category: 'online-communication', deadline: 23, estimated_duration: 20, urgent: true },
  device: { type: 'mobile' },
  interaction: { mode: 'touch' },
  environment: { contexts: ['public-space', 'outdoor'] },
}

// ---------- 求值器：比较与逻辑 ----------
describe('evaluateExpression · 比较/逻辑操作符', () => {
  it.each([
    ['task.category == \'online-communication\'', true],
    ['task.category != \'data-entry\'', true],
    ['task.deadline > 20', true],
    ['task.deadline < 20', false],
    ['task.deadline >= 23', true],
    ['task.deadline <= 22', false],
    ['device.type == \'mobile\' && task.urgent', true],
    ['device.type == \'desktop\' || task.urgent', true],
    ['(device.type == \'desktop\' || task.urgent) && task.deadline > 10', true],
  ] as [string, boolean][])('%s → %s', (expr: string, want: boolean) => {
    expect(evaluateExpression(expr, base)).toBe(want)
  })

  it('字符串值含连字符不被切分（N+1-③ 引号掩蔽踩坑回归）', () => {
    expect(evaluateExpression("environment.contexts contains 'public-space'", base)).toBe(true)
    expect(evaluateExpression("environment.contexts contains 'public'", base)).toBe(false) // 必须整词
  })

  it('contains：数组含值 / 非数组恒 false（ACT-004 形态）', () => {
    expect(evaluateExpression("environment.contexts contains 'outdoor'", base)).toBe(true)
    expect(evaluateExpression("device.type contains 'mobile'", base)).toBe(false)
  })

  it('in：值在数组字面量内（descriptor applies_when 形态）', () => {
    expect(evaluateExpression("domain in ['digital', 'service']", base)).toBe(true)
    expect(evaluateExpression("domain in ['industrial']", base)).toBe(false)
  })

  it('缺失字段 → undefined，与任何值比较为 false', () => {
    expect(evaluateExpression('task.nonexistent == \'x\'', base)).toBe(false)
    expect(evaluateExpression('task.nonexistent > 1', base)).toBe(false)
    expect(evaluateExpression("task.nonexistent in ['a']", base)).toBe(false)
  })

  it('布尔与负数字面量', () => {
    expect(evaluateExpression('task.urgent == true', base)).toBe(true)
    expect(evaluateExpression('-1 < 0', base)).toBe(true)
  })
})

// ---------- 求值器：算术（ACT-008 语义漂移回归钉） ----------
describe('evaluateExpression · 算术参与求值（ACT-008 回归）', () => {
  it('ACT-008 原始条件：deadline < estimated_duration * 1.2', () => {
    // deadline=23, duration=20 → 20*1.2=24 → 23<24 = true。
    // 旧解析器忽略 `* 1.2`，等价于 23<20 = false —— 本用例在旧实现下必红。
    expect(evaluateExpression('task.deadline < task.estimated_duration * 1.2', base)).toBe(true)
  })
  it('deadline 超过缓冲时为 false（防恒真）', () => {
    const p: Profile = { ...base, task: { ...base.task, deadline: 25 } }
    expect(evaluateExpression('task.deadline < task.estimated_duration * 1.2', p)).toBe(false)
  })
  it('乘除与加减链', () => {
    expect(evaluateExpression('10 / 2 == 5', base)).toBe(true)
    expect(evaluateExpression('task.deadline + 1 >= 24', base)).toBe(true)
    expect(evaluateExpression('task.deadline - 3 < 21', base)).toBe(true)
    expect(evaluateExpression('2 * 3 + 1 == 7', base)).toBe(true) // 优先级：乘先于加
    expect(evaluateExpression('(2 + 3) * 2 == 10', base)).toBe(true) // 括号覆盖优先级
  })
})

// ---------- ACT 激活 ----------
describe('evaluateActRules', () => {
  const rules = [
    { id: 'ACT-001', condition: "task.category == 'online-communication'", activates: ['WHO-F-001'], description: 'r1' },
    { id: 'ACT-002', condition: 'task.urgent', activates: ['WHO-F-002', 'WHO-F-003'], description: 'r2' },
    { id: 'ACT-003', condition: "task.category == 'online-communication'", activates: ['WHO-F-001'], description: 'r3' }, // 重复激活
    { id: 'ACT-BAD', condition: 'task.??? ???', activates: ['WHO-F-004'], description: 'bad' }, // 畸形条件
  ]
  it('命中激活、多目标、去重（首规则胜）、畸形规则不致命', () => {
    const out = evaluateActRules(rules, base)
    const ids = out.map(a => a.factorId)
    expect(ids).toEqual(['WHO-F-001', 'WHO-F-002', 'WHO-F-003'])
    expect(out[0].ruleId).toBe('ACT-001')
  })
  it('不命中时返回空', () => {
    expect(evaluateActRules(rules, { domain: 'industrial', task: { category: 'x' } })).toEqual([])
  })
})

// ---------- L2 闭包 ----------
// 注意：computeL2Closure 的契约 = build-data.mjs 归一化后的形状（anchor/targets/pair），
// 不是注册表原始字段（moderator/unavailable/dependent）——测试按真实契约构造。
describe('computeL2Closure', () => {
  it('DEP：锚在种子集且条件成立才传播，rel/from 正确', () => {
    const rules = [
      { id: 'DEP-001', type: 'depend', anchor: 'WHO-F-001', targets: ['WHO-F-009'], condition: "device.type == 'mobile'" },
      { id: 'DEP-002', type: 'depend', anchor: 'WHO-F-999', targets: ['WHO-F-010'], condition: 'always' }, // 锚不在种子集
      { id: 'DEP-003', type: 'depend', anchor: 'WHO-F-001', targets: ['WHO-F-011'], condition: "device.type == 'desktop'" }, // 条件不成立
    ]
    const { added, conflicts } = computeL2Closure(rules, base, ['WHO-F-001'])
    expect(added).toEqual([
      { factorId: 'WHO-F-009', viaRule: 'DEP-001', rel: 'depend', from: 'WHO-F-001', direction: undefined },
    ])
    expect(conflicts).toEqual([])
  })

  it('MOD 携带 direction；CMP 多目标；已存在的目标不重复加入', () => {
    const rules = [
      { id: 'MOD-001', type: 'moderate', anchor: 'WHO-F-002', targets: ['WHO-F-005'], direction: 'amplify', condition: 'always' },
      { id: 'CMP-001', type: 'compensate', anchor: 'WHO-F-002', targets: ['WHO-F-006', 'WHO-F-007'], condition: 'always' },
      { id: 'MOD-002', type: 'moderate', anchor: 'WHO-F-002', targets: ['WHO-F-005'], condition: 'always' }, // 重复目标
    ]
    const { added } = computeL2Closure(rules, base, ['WHO-F-002'])
    expect(added.map(a => [a.factorId, a.rel, a.direction])).toEqual([
      ['WHO-F-005', 'moderate', 'amplify'],
      ['WHO-F-006', 'compensate', undefined],
      ['WHO-F-007', 'compensate', undefined],
    ])
  })

  it('CNF：双方同时在种子集才记录冲突；不增删因素', () => {
    const rules = [{ id: 'CNF-001', type: 'conflict', pair: ['WHO-F-001', 'WHO-F-002'], priority_rule: 'a-wins', description: 'c' }]
    const both = computeL2Closure(rules, base, ['WHO-F-001', 'WHO-F-002'])
    expect(both.conflicts).toHaveLength(1)
    expect(both.conflicts[0].factorA).toBe('WHO-F-001')
    expect(both.added).toEqual([])
    const one = computeL2Closure(rules, base, ['WHO-F-001'])
    expect(one.conflicts).toEqual([])
  })

  it('链式传播（DEP 级联：种子 A → B → C）', () => {
    const rules = [
      { id: 'D1', type: 'depend', anchor: 'A', targets: ['B'], condition: 'always' },
      { id: 'D2', type: 'depend', anchor: 'B', targets: ['C'], condition: 'always' },
    ]
    const { added } = computeL2Closure(rules, base, ['A'])
    expect(added.map(a => a.factorId)).toEqual(['B', 'C'])
  })

  it('收敛守卫：超过 10 轮的链被截断（guard < 10 边界）', () => {
    // 15 级链**逆序**排列：锚在数组后段 → 每轮只推进一级 → 第 10 轮后守卫截断
    //（顺序数组会在单轮内级联全解，不触发守卫——守卫防的是乱序/环状依赖）
    const rules = Array.from({ length: 15 }, (_, i) => ({
      id: `L${i}`, type: 'depend', anchor: `a${i}`, targets: [`a${i + 1}`], condition: 'always',
    })).reverse()
    const { added } = computeL2Closure(rules, base, ['a0'])
    expect(added.length).toBeLessThanOrEqual(10)
    expect(added.map(a => a.factorId)).toEqual(Array.from({ length: added.length }, (_, i) => `a${i + 1}`))
  })

  it('畸形规则（缺 anchor / 坏条件）被捕获，不影响其余规则', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const rules = [
      { id: 'BAD-1', type: 'depend', condition: 'task.??? ???', targets: ['X'] }, // 无 anchor → skip
      { id: 'OK-1', type: 'moderate', anchor: 'A', targets: ['B'], condition: 'always' },
    ]
    const { added } = computeL2Closure(rules, base, ['A'])
    expect(added.map(a => a.factorId)).toEqual(['B'])
    warn.mockRestore()
  })
})

// ---------- L3 评分 ----------
describe('computeL3Scores', () => {
  const factors = [
    { id: 'F-A', weights: { coverage: 'high', frequency: 'high', effort: 'high' }, evidence: 'A' },
    { id: 'F-B', weights: { coverage: 'low', frequency: 'low', effort: 'low' }, evidence: 'D' },
    { id: 'F-C', evidence: 'C' }, // 无 weights → 默认 medium(0.5)
  ]
  const weights = { coverage: 1, frequency: 0, effort: 0 }

  it('结构分 = 0.7*权重 + 0.3*证据；默认权重 medium；wSum=0 不除零', () => {
    const rows = computeL3Scores({ factors, l1Activated: [], l2Added: [], facets: [], profile: base, weights })
    const byId = Object.fromEntries(rows.map(r => [r.factorId, r]))
    // F-A: 权重分 1*1/1=1，证据 1 → 0.7+0.3=1
    expect(byId['F-A'].score).toBeCloseTo(1)
    // F-B: 权重分 0，证据 0.25 → 0*0.7+0.25*0.3=0.075
    expect(byId['F-B'].score).toBeCloseTo(0.075)
    // F-C: 权重分 0.5，证据 0.5 → 0.5
    expect(byId['F-C'].score).toBeCloseTo(0.5)
  })

  it('L1 命中：+0.35 / l1 / high / l1Rules 记录', () => {
    const rows = computeL3Scores({
      factors: [factors[0]], l1Activated: [{ factorId: 'F-A', ruleId: 'ACT-001', ruleDescription: '' }],
      l2Added: [], facets: [], profile: base, weights,
    })
    expect(rows[0].provenance).toBe('l1')
    expect(rows[0].confidence).toBe('high')
    expect(rows[0].l1Rules).toEqual(['ACT-001'])
    expect(rows[0].score).toBe(1) // 1+0.35 封顶
  })

  it('L2 命中：+0.2 / l2 / medium；l2Via 映射', () => {
    const rows = computeL3Scores({
      factors: [factors[1]], l1Activated: [], 
      l2Added: [{ factorId: 'F-B', viaRule: 'DEP-9', rel: 'depend', from: 'F-A' }],
      facets: [], profile: base, weights,
    })
    expect(rows[0].provenance).toBe('l2')
    expect(rows[0].confidence).toBe('medium')
    expect(rows[0].l2Via).toEqual([{ rule: 'DEP-9', rel: 'depend', from: 'F-A', direction: undefined }])
  })

  it('facet 命中：applies_when 对 profile 求值；无 L1/L2 时 provenance=facet', () => {
    const facets = [
      { id: 'FC-1', factor_id: 'F-C', applies_when: "device.type == 'mobile'" },
      { id: 'FC-2', factor_id: 'F-C', applies_when: "device.type == 'desktop'" }, // 不命中
      { id: 'FC-3', factor_id: 'F-C', applies_when: 'task.??? ???' }, // 畸形 → 视为未命中
    ]
    const rows = computeL3Scores({ factors: [factors[2]], l1Activated: [], l2Added: [], facets, profile: base, weights })
    expect(rows[0].facetHits).toEqual(['FC-1'])
    expect(rows[0].provenance).toBe('facet')
    expect(rows[0].confidence).toBe('medium')
  })

  it('加成封顶 1；排序分数降序、同分按 ID 确定性', () => {
    const rows = computeL3Scores({
      factors: [{ id: 'B-2', evidence: 'A' }, { id: 'A-1', evidence: 'A' }],
      l1Activated: [{ factorId: 'A-1', ruleId: 'R', ruleDescription: '' }, { factorId: 'B-2', ruleId: 'R', ruleDescription: '' }],
      l2Added: [], facets: [], profile: base, weights,
    })
    expect(rows.every(r => r.score <= 1)).toBe(true)
    expect(rows.map(r => r.factorId)).toEqual(['A-1', 'B-2']) // 同分按 ID
  })
})
