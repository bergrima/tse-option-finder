'use client';

import { useEffect, useState } from 'react';
import { checkExtension, type ExtensionConnection } from '@/lib/rivas-extension';

export function useRivasConnection(requireStrategyCollateral = false) {
  const [connection, setConnection] = useState<ExtensionConnection>('checking');
  useEffect(() => {
    let mounted = true;
    void checkExtension(requireStrategyCollateral).then(result => { if (mounted) setConnection(result); });
    return () => { mounted = false; };
  }, [requireStrategyCollateral]);
  return [connection, setConnection] as const;
}
