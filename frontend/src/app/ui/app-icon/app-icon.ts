import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

import { AppEntry } from '../../core/apps/app-registry';

/**
 * An app pictogram on its tinted tile (D-42): 88 px launcher tile (radius 22) or 28 px
 * navbar badge. The SVG file is used as a CSS mask painted with the tone's ink token, so
 * the two-tone icon (stroke + 18 % fill) follows light and dark without any hex colour.
 */
@Component({
  selector: 'mc-app-icon',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'contents' },
  template: `
    <span
      aria-hidden="true"
      class="grid shrink-0 place-items-center border border-border"
      [class]="boxClass()"
      [style.background-color]="tint()"
      data-testid="app-icon"
      [attr.data-tone]="app().tone"
    >
      <span class="block" [class]="glyphClass()" [style]="glyphStyle()"></span>
    </span>
  `,
})
export class AppIcon {
  readonly app = input.required<AppEntry>();
  readonly size = input<'tile' | 'small'>('tile');

  protected readonly tint = computed(() => `var(--mc-tile-${this.app().tone}-tint)`);
  protected readonly glyphStyle = computed(() => {
    const mask = `url('${this.app().icon}') center / contain no-repeat`;
    return {
      'background-color': `var(--mc-tile-${this.app().tone}-ink)`,
      mask,
      '-webkit-mask': mask,
    };
  });
  protected readonly boxClass = computed(() =>
    this.size() === 'tile'
      ? 'size-[88px] rounded-launcher-tile transition-[translate,box-shadow] duration-200 ' +
        'group-hover:-translate-y-[3px] group-hover:shadow-hover motion-reduce:transition-none ' +
        'motion-reduce:group-hover:translate-y-0'
      : 'size-7 rounded-[8px]',
  );
  protected readonly glyphClass = computed(() =>
    this.size() === 'tile' ? 'size-[42px]' : 'size-4',
  );
}
