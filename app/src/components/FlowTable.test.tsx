import { describe, expect, it } from 'vitest';
import { endpointLabel } from './FlowTable';

describe('endpointLabel', () => {
  it('names an endpoint by pod, service, instance or address, whichever has a text', () => {
    expect(endpointLabel({ podName: 'api-1', podNamespace: 'shop' })).toBe('shop/api-1');
    expect(endpointLabel({ podName: '', serviceName: '', instanceId: '', ip: '10.0.0.7' })).toBe('10.0.0.7');
    expect(endpointLabel({ serviceName: '', instanceId: 'i-0a' })).toBe('i-0a');
    expect(endpointLabel({ serviceName: '' })).toBe('—');
  });
});
