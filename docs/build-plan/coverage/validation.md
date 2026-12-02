# Coverage: Laravel validation (FormRequests) → steps

Laravel keeps each endpoint's input rules in a FormRequest class under `app/Http/Requests` (52 classes). The step files name the controllers, but most never name these classes, so this list ties every one to the step that builds its endpoints. Checked on 2026-12-02.

**Rule:** when a step builds an endpoint, copy the rules of its FormRequest into the DTO (required fields, lengths, formats, `exists`/`unique` checks, money precision). Stricter is fine; looser is not, because the migrated data and the frontend's forms assume them.

| Step | FormRequests (`app/Http/Requests/…`) |
|---|---|
| 02 | `Auth/ConfirmPasswordRequest` · `Auth/ForgotPasswordRequest` |
| 03 | `Administrator/Role/RoleRequest` |
| 04 | `Landlord/Shop/ShopRequest` |
| 06 | `Auth/UserJoinRequest` · `Landlord/User/UserRequest` · `Profile/ProfilePasswordRequest` · `Profile/ProfileRequest` |
| 07 | `Landlord/PaymentMethod/PaymentMethodRequest` · `Setting/Email/EmailSettingRequest` |
| 10 | `Template/TemplateRequest` |
| 11 | `Landlord/Customer/CustomerRequest` · `Landlord/Dealer/DealerRequest` · `Landlord/Supplier/SupplierRequest` · `Pos/Contact/ContactRequest` |
| 12 | `Landlord/Attribute/AttributeRequest` · `Landlord/Brand/BrandRequest` · `Landlord/Category/CategoryRequest` · `Pos/Product/ProductRequest` |
| 13 | `Landlord/Ecommerce/SeoUpdateRequest` · `Pos/Care/CareRequest` · `Pos/Product/ProductBarcodeRequest` · `Pos/SpecificationGroup/SpecificationGroupRequest` |
| 15 | `Landlord/Customer/CustomerPaymentRequest` · `Pos/Payment/PaymentRequest` |
| 16 | `Landlord/Expense/ExpenseCategoryRequest` · `Landlord/Expense/ExpenseRequest` · `Landlord/IncomeRequest` · `Pos/Director/DirectorRequest` · `Pos/Investment/InvestmentRequest` |
| 17 | `Pos/Purchase/PurchaseRequest` · `Pos/PurchaseReturn/PurchaseReturnRequest` |
| 18 | `Pos/Sale/SaleRequest` |
| 19 | `Pos/SaleReturn/SaleReturnRequest` · `Pos/Warranty/WarrantyClaimRequest` |
| 26 | `Ecommerce/Emi/EmiBankRequest` · `PreOwned/PreOwnedRequest` |
| 27 | `Ecommerce/Career/CareerRequest` · `Ecommerce/Faq/FaqCategoryRequest` · `Ecommerce/Faq/FaqRequest` · `Ecommerce/Outlet/OutletRequest` · `Landlord/Ecommerce/OurTeam/OurTeamRequest` · `Landlord/News/NewsRequest` · `Landlord/Slider/SliderRequest` · `Pos/Blog/BlogCategoryRequest` · `Pos/Blog/BlogPostRequest` · `Pos/Blog/BlogTagRequest` · `Pos/Page/PageRequest` · `Pos/Page/TekzoPageRequest` |

## Not ported
| Class | Why |
|---|---|
| `Auth/RegisterRequest` | Not used by any controller; there is no sign-up (step 02, owner decision 2026-12-02). |
| `Landlord/IncomeCategoryRequest` | Not used by any controller; income categories validate inline (step 16). |
| `CustomRule/MaxDigitsPrecision` | Money fields: at most N digits in total. Covered by the DTO money format (up to 11 whole digits and 2 decimals) and `Decimal(15, 4)` columns. |
