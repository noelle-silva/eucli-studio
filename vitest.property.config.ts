import { defineConfig } from 'vitest/config'

// 属性测试专用配置：只跑 *.property.test.ts，与常规单测、性能基准彼此独立。
// 固定种子与运行次数由 src/domain/domainInvariants.property.test.ts 统一控制，
// 可用 PROPERTY_SEED 覆盖种子复现反例。
export default defineConfig({
  test: {
    include: ['src/**/*.property.test.ts'],
    exclude: ['**/node_modules/**', '**/dist/**'],
    testTimeout: 30000,
  },
})
