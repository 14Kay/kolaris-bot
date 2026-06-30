/*
 * @Description:
 * @Author: 14K
 * @Date: 2024-11-14 22:15:39
 * @LastEditTime: 2024-11-18 15:26:57
 * @LastEditors: 14K
 */
import type { PluginContext } from './../context'
import type { MaybePromise } from './../scope'

export interface PluginConfig {
	name?: string
	type?: 'module' | 'commonjs'
	version?: string
	description?: string
	quote?: boolean
	prefix?: string
	blackGroups?: number[]
	blackUsers?: number[]
	[key: string]: any
}

export interface BotPlugin<TConfig extends PluginConfig = PluginConfig> {
	setup: (ctx: PluginContext<TConfig>, pluginConfig?: TConfig) => MaybePromise<void | { dispose?: () => MaybePromise<void> }>
}
