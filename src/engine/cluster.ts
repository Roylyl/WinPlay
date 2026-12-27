import type { CpStack } from './protocol/cpStack'
import { VideoFrameGate } from './videoFrameGate'

// MGU22 carplay.conf KOMBI_DISPLAY.AZV_HIGH. Insets are canvas-relative.
export const instrumentDisplay = {
  // The authenticated /info reply supplies maxFPS separately from carplay.conf.
  widthPixels: 1920, heightPixels: 900, fps: 60,
  widthPhysicalMm: 234, heightPhysicalMm: 110,
  viewArea: { left: 0, top: 0, right: 0, bottom: 0 },
  safeArea: { left: 514, top: 192, right: 794, bottom: 182 }
}

export class ClusterReceiver {
  private owner?: CpStack
  private wanted = false
  private configured = false
  private gate = new VideoFrameGate({
    send: frame => this.send({ type: 'cluster-frame', ...frame }),
    pause: paused => this.owner?.setClusterBackpressure(paused),
    requestKey: () => this.owner?.forceClusterKeyframe()
  })

  constructor(private send: (message: object) => void) {}

  select(stack?: CpStack) {
    if (this.owner === stack) return
    this.reset()
    this.owner = stack
    if (!stack) return
    stack.on('cluster-requested', () => {
      if (this.owner === stack && this.wanted) this.send({ type: 'cluster-requested' })
    })
    stack.on('cluster-video-config', (data: Buffer) => {
      if (this.owner !== stack || !this.wanted) return
      this.configured = true
      this.send({ type: 'cluster-config', generation: this.gate.configure(data), data })
    })
    stack.on('cluster-video-frame', (data: Buffer) => {
      if (this.owner === stack && this.configured) this.gate.push(data, Number(process.hrtime.bigint()/1000n))
    })
    stack.on('cluster-video-ended', () => {
      if (this.owner === stack) this.reset()
    })
    stack.once('session-ended', () => {
      if (this.owner === stack) this.select()
    })
    if (this.wanted) stack.setClusterStreamActive(true)
  }

  private reset() {
    this.configured = false
    this.gate.close()
    this.send({ type: 'cluster-ended' })
  }

  command(msg: {command?: string, active?: boolean, generation?: number, frameId?: number}) {
    switch (msg?.command) {
      case 'cluster-active':
        this.wanted = msg.active === true
        if (!this.wanted) this.reset()
        this.owner?.setClusterStreamActive(this.wanted)
        break
      case 'cluster-key': this.owner?.forceClusterKeyframe(); break
      case 'cluster-ack': this.gate.ack(msg); break
    }
  }

  tick() { if (this.configured) this.gate.tick() }
}
