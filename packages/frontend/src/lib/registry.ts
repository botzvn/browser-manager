import React, { type ElementType, type ReactNode } from "react";

import { applyFeatureGates, type FeatureGateMap } from "./featureGate";

export interface MenuItem {
  icon: ElementType;
  label: string;
  path?: string;
  badge?: string;
  active?: boolean;
  section?: string;
  permissions?: string[];
  alwaysShow?: boolean;
  visibility?: "hidden" | "teaser" | "visible";
}

export interface ExtensionRoute {
  path: string;
  element: ReactNode;
  children?: ExtensionRoute[];
  index?: boolean;
  layout?: "main" | "empty";
}

export interface BrandConfig {
  icon?: ElementType;
  title: string;
  titleAccent?: string;
  subtitle?: string;
}

export interface AuthStateResult {
  isLoggedIn: boolean;
  tier: string | null;
  token?: string | null;
}

type RegistryListener = () => void;
type SlotComponent = React.ComponentType<any>;

class FrontendRegistry {
  private menuItems: MenuItem[] = [];
  private routes: ExtensionRoute[] = [];
  private brand: BrandConfig | null = null;
  private rawPermissions: string[] = [];
  private activePermissions: string[] = [];
  private featureGates: FeatureGateMap | null = null;
  private AuthWrapper?: React.ElementType;
  private listeners: Set<RegistryListener> = new Set();
  private slots: Map<string, SlotComponent> = new Map();
  private authStateResolver: () => AuthStateResult = () => ({
    isLoggedIn: false,
    tier: "opensource", // Default to "opensource" in core edition to unlock all options without auth
  });

  setAuthStateResolver(resolver: () => AuthStateResult) {
    this.authStateResolver = resolver;
  }

  getAuthState(): AuthStateResult {
    return this.authStateResolver();
  }

  setAuthWrapper(wrapper: React.ElementType) {
    this.AuthWrapper = wrapper;
  }

  getAuthWrapper() {
    return this.AuthWrapper || (({ children }: { children: ReactNode }) => children);
  }

  subscribe(listener: RegistryListener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  notify() {
    this.listeners.forEach((l) => l());
  }

  /**
   * Nhận featureGates từ server và re-apply lên raw permissions hiện tại.
   * Gọi trước setPermissions, hoặc sau nếu gates đến muộn hơn.
   */
  setFeatureGates(gates: FeatureGateMap | null) {
    this.featureGates = gates;
    this.activePermissions = applyFeatureGates(this.rawPermissions, gates);
    this.notify();
  }

  /**
   * Set permissions thô từ server. Feature gates sẽ được apply tự động.
   * Effective permissions = permissions ∩ (UI_VERSION >= gate.minUiVersion).
   */
  setPermissions(permissions: string[]) {
    this.rawPermissions = permissions;
    this.activePermissions = applyFeatureGates(permissions, this.featureGates);
    this.notify();
  }

  hasPermission(requiredPermissions?: string[]) {
    if (!requiredPermissions || requiredPermissions.length === 0) return true;
    if (!this.activePermissions || this.activePermissions.length === 0) return false;
    if (this.activePermissions.includes("!*")) return false;

    const matchSingle = (required: string): boolean => {
      if (this.activePermissions.includes("!" + required)) return false;
      const colonIdx = required.indexOf(":");
      if (colonIdx > 0) {
        const resourceWildcardDeny = "!" + required.substring(0, colonIdx) + ":*";
        if (this.activePermissions.includes(resourceWildcardDeny)) return false;
      }

      if (this.activePermissions.includes("*")) return true;
      if (this.activePermissions.includes(required)) return true;
      if (colonIdx > 0) {
        const resourceWildcard = required.substring(0, colonIdx) + ":*";
        if (this.activePermissions.includes(resourceWildcard)) return true;
      }
      return false;
    };

    return requiredPermissions.some((required) => matchSingle(required));
  }

  registerMenuItem(item: MenuItem) {
    this.menuItems.push(item);
    this.notify();
  }

  registerRoute(route: ExtensionRoute) {
    this.routes.push(route);
  }

  /**
   * Đăng ký một UI component vào slot.
   * Pro gọi trong registerProModules(), core gọi renderSlot() để render.
   * Nếu slot chưa được đăng ký, renderSlot() trả về null.
   */
  registerSlot(name: string, component: SlotComponent): void {
    this.slots.set(name, component);
    this.notify();
  }

  /**
   * Render slot theo tên, truyền props vào component.
   * Trả về null nếu slot chưa được đăng ký (hành vi mặc định của core build).
   */
  renderSlot(name: string, props?: Record<string, any>): ReactNode {
    const Comp = this.slots.get(name);
    if (!Comp) return null;
    return React.createElement(Comp, props ?? {});
  }

  setBrand(brand: BrandConfig) {
    this.brand = brand;
    this.notify();
  }

  getMenuItems() {
    return this.menuItems;
  }

  getRoutes() {
    return this.routes;
  }

  getBrand() {
    return this.brand;
  }
}

export const registry = new FrontendRegistry();
