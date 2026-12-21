import { ILLMProvider, IProviderFactory } from '../core/interfaces.js';
import { ApiProtocol } from '../core/types.js';
import { AnthropicCompatibleProvider } from './anthropicProvider.js';
import { OpenAICompatibleProvider } from './openAIProvider.js';

export class ProviderFactory implements IProviderFactory {
  private readonly registry: Map<ApiProtocol, ILLMProvider>;

  constructor(providers?: ILLMProvider[]) {
    const openAI = new OpenAICompatibleProvider();
    const list = providers ?? [openAI, new AnthropicCompatibleProvider(openAI)];
    this.registry = new Map(list.map((p) => [p.protocol, p]));
  }

  public register(provider: ILLMProvider): void {
    this.registry.set(provider.protocol, provider);
  }

  public create(protocol: ApiProtocol): ILLMProvider {
    const provider = this.registry.get(protocol);
    if (!provider) {
      throw new Error(`Unsupported API protocol: ${protocol}`);
    }
    return provider;
  }
}
