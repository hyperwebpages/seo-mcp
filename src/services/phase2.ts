export async function gbpPerformanceStub(): Promise<{ status: 'disabled' | 'pending'; message: string }> {
  return {
    status: 'pending',
    message:
      'Google Business Profile Performance API integration is stubbed. Enable ENABLE_GBP_PERFORMANCE when API access is granted.',
  };
}

export async function bingBacklinksStub(): Promise<{ status: 'disabled' | 'pending'; message: string }> {
  return {
    status: 'pending',
    message:
      'Bing Webmaster Tools backlinks integration is stubbed. Enable ENABLE_BING_BACKLINKS when credentials are available.',
  };
}
