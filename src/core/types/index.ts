/*
 * @Description:
 * @Author: 14K
 * @Date: 2024-11-15 17:04:51
 * @LastEditTime: 2024-11-21 14:23:11
 * @LastEditors: 14K
 */
import type { Config } from '@14kay/icqq-plus'
import type { PluginScope } from './../../plugin/scope'
import type { PluginConfig } from './../../plugin/types'
import type { RendererConfig } from './../../render'

export interface PluginManifest extends PluginConfig {
	name?: string
	main?: string
	displayName?: string
}

export interface PluginInfo {
	// 插件管理 ID，固定使用插件目录名，方便 on/off/reboot 和热卸载定位
	id: string
	// 插件目录名，只用于定位文件
	dir: string
	// 插件目录绝对路径
	path: string
	// 插件 package.json 绝对路径
	packagePath: string
	// package.json 中声明的插件信息与配置
	info: PluginManifest
}

// 保存的插件启停状态
export interface PluginJson {
	// 启用的插件包括了 error 和 actived，保存插件目录 ID
	enabled: string[]
	// 启用时出错的插件，保存插件目录 ID
	error: string[]
	// 加载成功的插件，保存插件目录 ID
	actived: string[]
}

export interface PluginRuntime {
	id: string
	info: PluginInfo
	config: PluginManifest
	scope: PluginScope
	setupResult?: unknown
	dispose: () => Promise<void>
}

export interface KolarisConfig {
	/* icqq配置项 */
	config: Config
	uin: number
	/* 管理bot的前缀（仅私聊有效） */
	command: string
	password?: string
	/* 插件目录（相对路径） */
	pluginDir?: string
	/* bot主人 */
	master?: number[] | number
	logPrefix?: string
	renderer?: RendererConfig
}
