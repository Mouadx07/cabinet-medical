import { Type } from '@angular/core';
import { HttpTestingController } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { MessageService } from 'primeng/api';

import { RoleEnum } from '../../../core/api/models/role-enum';

import { settle } from '../../../core/auth/testing/auth-fakes';
import { NotificationService } from '../../../core/notifications/notification.service';
import { shellProviders, signIn } from '../../../shell/testing/shell-testing';
import { query } from '../../../testing/dom';

/**
 * Test harness of a page, signed in as the Responsable (§3.2, D-02) unless another role is
 * given (billing pages are tested for each role of the matrix).
 */
export class PageHarness<C> {
  backend!: HttpTestingController;
  fixture!: ComponentFixture<C>;
  root!: HTMLElement;
  navigate!: ReturnType<typeof vi.spyOn>;
  success!: ReturnType<typeof vi.spyOn>;
  failure!: ReturnType<typeof vi.spyOn>;

  constructor(
    private readonly component: Type<C>,
    private readonly role: RoleEnum | readonly RoleEnum[] = 'RESPONSABLE',
  ) {}

  async render(inputs: Record<string, unknown> = {}): Promise<void> {
    TestBed.configureTestingModule({ providers: [provideRouter([]), ...shellProviders()] });
    vi.spyOn(TestBed.inject(MessageService), 'add');
    this.backend = TestBed.inject(HttpTestingController);
    await signIn(this.role);
    this.navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    this.success = vi.spyOn(TestBed.inject(NotificationService), 'success');
    this.failure = vi.spyOn(TestBed.inject(NotificationService), 'error');
    this.fixture = TestBed.createComponent(this.component);
    for (const [name, value] of Object.entries(inputs)) {
      this.fixture.componentRef.setInput(name, value);
    }
    this.root = this.fixture.nativeElement as HTMLElement;
    await this.done();
  }

  async done(): Promise<void> {
    await settle();
    await this.fixture.whenStable();
    this.fixture.detectChanges();
  }

  /** Types into an input or picks a select option, then leaves the field. */
  type(selector: string, value: string): void {
    const input = query<HTMLInputElement | HTMLSelectElement>(this.root, selector);
    input.value = value;
    input.dispatchEvent(new Event(input instanceof HTMLSelectElement ? 'change' : 'input'));
    input.dispatchEvent(new Event('blur'));
  }

  async click(selector: string): Promise<void> {
    query<HTMLElement>(this.root, selector).click();
    await this.done();
  }

  async save(): Promise<void> {
    await this.click('[data-testid="form-save"]');
  }

  text(selector: string): string {
    return query(this.root, selector).textContent?.trim() ?? '';
  }

  /** The `FormData` body of a multipart request, as a plain object of strings / files. */
  static fields(body: unknown): Record<string, FormDataEntryValue> {
    return Object.fromEntries((body as FormData).entries());
  }

  verify(): void {
    this.backend.verify();
    vi.restoreAllMocks();
  }
}
