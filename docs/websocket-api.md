# WebSocket API 使用指南

## 快速开始

新的插件 API 通过 `ctx.ws.server()` 创建 WebSocket 服务。服务、连接和客户端都会绑定到插件作用域，插件卸载时会自动关闭。

```typescript
import { defineBotPlugin } from 'kolaris-bot'

export default defineBotPlugin({
	setup(ctx) {
		const server = ctx.ws.server(3001)

		server.onConnection((socket) => {
			ctx.logger.info('新客户端连接')

			socket.on('message', (data) => {
				socket.send(JSON.stringify({
					type: 'echo',
					data: data.toString(),
				}))
			})
		})
	},
})
```

## OpenClaw 适配器示例

不要在每个 WebSocket connection 内再注册 bot 消息监听。正确模式是：WebSocket 服务维护连接集合，QQ 消息监听只注册一次，然后广播到当前连接。

```typescript
import { defineBotPlugin } from 'kolaris-bot'

export default defineBotPlugin({
	setup(ctx) {
		const server = ctx.ws.server(3001)

		server.onConnection((socket) => {
			socket.on('message', async (data) => {
				const message = JSON.parse(data.toString())

				if (message.type === 'send_qq') {
					await ctx.client.pickGroup(message.target_id)
						.sendMsg(message.content)
				}
			})
		})

		ctx.on.groupMessage((event) => {
			server.broadcastJson({
				type: 'qq_message',
				content: event.raw_message,
				sender: event.sender.user_id,
				groupId: event.group_id,
			})
		})
	},
})
```

## API 参考

### `ctx.ws.server(port, options?)`

创建插件作用域内的 WebSocket server。

- **port**: `number` - 监听端口
- **options**: `Partial<ServerOptions>` - `ws` 库配置
- 返回：
  - `connections`: 当前连接集合
  - `onConnection(handler)`: 注册连接处理器
  - `broadcast(data)`: 广播原始数据
  - `broadcastJson(data)`: 广播 JSON
  - `close()`: 主动关闭 server 和 active sockets

### `ctx.ws.client(url, options?)`

创建插件作用域内的 WebSocket client，插件卸载时自动关闭。

## 注意事项

1. 插件卸载时会停止接受新连接，并关闭/终止 active sockets。
2. 同一插件内每个端口只能创建一个 WebSocket server。
3. 避免在 connection handler 内重复注册 `ctx.on.groupMessage()` 这类全局监听。
4. 如果需要向所有连接转发 QQ 消息，使用 `server.broadcastJson()`。
