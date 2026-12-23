import type { NeuralGpuAction } from '../../../../shared/neural/actions/gpu'
import { readNeuralRunPodStatus } from '../NeuralRunPodTools'
import { defaultGpuLeasePorts } from './gpuLeasePorts'
import { GpuLeaseService } from './gpuLeaseService'
import type { NeuralActionFamily } from './types'

const leases = new GpuLeaseService(defaultGpuLeasePorts)
export const gpuFamily: NeuralActionFamily<NeuralGpuAction> = {
  id: 'gpu', label: 'GPU RunPod', kinds: ['rent_lipsync_gpu', 'adjust_gpu_lease', 'terminate_gpu_lease'],
  preview: (s, a) => leases.preview(s, a),
  dispatch: (s, a, f, r, check) => leases.dispatch(s, a, f, r, check),
  reconcile: (s, a, id) => leases.reconcile(s, a, id),
  recover: (s, a, r) => leases.recover(s, a, r),
  options: s => leases.options(s),
  status: async s => [...await leases.status(s), ...await readNeuralRunPodStatus(s)],
}
