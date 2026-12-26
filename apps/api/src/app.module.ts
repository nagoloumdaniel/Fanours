import { Module, type DynamicModule } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { DEPS, type AppDeps } from './common/deps.js';
import { AddressController } from './modules/account/address.controller.js';
import { CartController } from './modules/cart/cart.controller.js';
import { CartService } from './modules/cart/cart.service.js';
import { CheckoutController } from './modules/checkout/checkout.controller.js';
import { CheckoutService } from './modules/checkout/checkout.service.js';
import { AuthController } from './modules/auth/auth.controller.js';
import { AuthGuard } from './modules/auth/auth.guard.js';
import { AuthService } from './modules/auth/auth.service.js';
import {
  BusinessAdminController,
  BusinessController,
} from './modules/business/business.controller.js';
import { BusinessService } from './modules/business/business.service.js';
import { CatalogAdminController } from './modules/catalog/catalog-admin.controller.js';
import { CatalogController } from './modules/catalog/catalog.controller.js';
import { CatalogService } from './modules/catalog/catalog.service.js';
import {
  ComplianceAdminController,
  ProductChangeController,
  ImportEstimateController,
} from './modules/compliance/compliance.controller.js';
import { HsReviewController } from './modules/compliance/hs-review.controller.js';
import { QuoteAdminController, QuoteController } from './modules/quote/quote.controller.js';
import { QuoteService } from './modules/quote/quote.service.js';
import { ComplianceService } from './modules/compliance/compliance.service.js';
import { ContentAdminController, ContentController } from './modules/content/content.controller.js';
import { CouponsAdminController, CouponsController } from './modules/coupons/coupons.controller.js';
import { CouponsService } from './modules/coupons/coupons.service.js';
import { FxAdminController, FxController, FxService } from './modules/fx/fx.js';
import { AccountController } from './modules/account/account.controller.js';
import { MfaController } from './modules/mfa/mfa.controller.js';
import { MfaService } from './modules/mfa/mfa.service.js';
import {
  EmailQueueController,
  NotificationController,
} from './modules/notification/notification.controller.js';
import { InvoiceService } from './modules/payment/invoice.service.js';
import { PaymentController, RefundController } from './modules/payment/payment.controller.js';
import { PaymentService } from './modules/payment/payment.service.js';
import { RefundService } from './modules/payment/refund.service.js';
import { WebhookService } from './modules/payment/webhook.service.js';
import { PriceChangeController, PricingController } from './modules/pricing/pricing.controller.js';
import { PricingService } from './modules/pricing/pricing.service.js';
import { ContactController } from './modules/support/contact.controller.js';
import { SupportController } from './modules/support/support.controller.js';
import { StockController } from './modules/stock/stock.controller.js';
import { StockService } from './modules/stock/stock.service.js';
import {
  ShipmentAdminController,
  ShipmentController,
} from './modules/shipment/shipment.controller.js';
import { OrderDocumentsService } from './modules/shipment/order-documents.service.js';
import { ShipmentService } from './modules/shipment/shipment.service.js';
import { ReturnsAdminController, ReturnsController } from './modules/returns/returns.controller.js';
import { ReturnsService } from './modules/returns/returns.service.js';
import { SearchController } from './modules/search/search.controller.js';
import { SearchService } from './modules/search/search.service.js';
import { OrdersAdminController } from './modules/orders-admin/orders-admin.controller.js';
import { OrdersAdminService } from './modules/orders-admin/orders-admin.service.js';
import { CatalogCsvController } from './modules/catalog/catalog-csv.controller.js';
import { CatalogCsvService } from './modules/catalog/catalog-csv.service.js';
import { MediaController } from './modules/media/media.controller.js';
import { StockAdminController } from './modules/stock/stock-admin.controller.js';
import { AdminController } from './modules/rbac/admin.controller.js';
import { ApprovalService } from './modules/rbac/approval.service.js';
import { RbacGuard } from './modules/rbac/rbac.guard.js';
import { RbacService } from './modules/rbac/rbac.service.js';

import { AnalyticsController } from './modules/analytics/analytics.controller.js';
import { AuditController } from './modules/audit/audit.controller.js';
import { CustomersController } from './modules/customers/customers.controller.js';
import { FinanceController } from './modules/finance/finance.controller.js';
import { LogisticsController } from './modules/logistics/logistics.controller.js';

@Module({})
export class AppModule {
  static register(deps: AppDeps): DynamicModule {
    return {
      module: AppModule,
      controllers: [
        AuthController,
        MfaController,
        AccountController,
        AdminController,
        CatalogController,
        CatalogAdminController,
        PricingController,
        PriceChangeController,
        StockController,
        SearchController,
        ImportEstimateController,
        ComplianceAdminController,
        ProductChangeController,
        HsReviewController,
        CouponsController,
        CouponsAdminController,
        FxController,
        FxAdminController,
        CartController,
        CheckoutController,
        AddressController,
        PaymentController,
        RefundController,
        NotificationController,
        EmailQueueController,
        BusinessController,
        BusinessAdminController,
        QuoteController,
        QuoteAdminController,
        ShipmentController,
        ShipmentAdminController,
        ReturnsController,
        ReturnsAdminController,
        OrdersAdminController,
        CatalogCsvController,
        MediaController,
        StockAdminController,
        AuditController,
        AnalyticsController,
        CustomersController,
        FinanceController,
        LogisticsController,
        ContentController,
        ContentAdminController,
        ContactController,
        SupportController,
      ],
      providers: [
        { provide: DEPS, useValue: deps },
        // Global : toute route exige une session complète, sauf annotation.
        { provide: APP_GUARD, useClass: AuthGuard },
        // Après AuthGuard : les permissions supposent une session résolue.
        { provide: APP_GUARD, useClass: RbacGuard },
        AuthService,
        RbacService,
        ApprovalService,
        MfaService,
        CatalogService,
        PricingService,
        StockService,
        SearchService,
        ComplianceService,
        CouponsService,
        FxService,
        CartService,
        CheckoutService,
        InvoiceService,
        WebhookService,
        PaymentService,
        RefundService,
        BusinessService,
        QuoteService,
        ShipmentService,
        OrderDocumentsService,
        ReturnsService,
        OrdersAdminService,
        CatalogCsvService,
      ],
    };
  }
}
