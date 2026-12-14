import ManagedSettings
import ManagedSettingsUI
import UIKit

/// Shows MİRA's calm, guilt-free Turkish pause screen whenever an iPhone Screen Time
/// daily limit or Focus Shield activates on a distracting app.
final class MiraShieldConfiguration: ShieldConfigurationDataSource {
    override func configuration(shielding application: Application) -> ShieldConfiguration {
        let appName = application.localizedDisplayName ?? "Bu uygulama"
        return ShieldConfiguration(
            backgroundBlurStyle: .systemUltraThinMaterialDark,
            backgroundColor: UIColor(red: 0.09, green: 0.09, blue: 0.14, alpha: 0.96),
            title: ShieldConfiguration.Label(
                text: "MİRA · Nazik Mola (\(appName))",
                color: .white
            ),
            subtitle: ShieldConfiguration.Label(
                text: "Yargı yok — beynin küçük bir nefes aramış olabilir. Şimdi kaldığın 2 dakikalık adıma dönelim mi?",
                color: UIColor(red: 0.82, green: 0.80, blue: 0.92, alpha: 1.0)
            ),
            primaryButtonLabel: ShieldConfiguration.Label(
                text: "MİRA'ya Dön",
                color: UIColor(red: 0.08, green: 0.08, blue: 0.10, alpha: 1.0)
            ),
            primaryButtonBackgroundColor: UIColor(red: 0.97, green: 0.75, blue: 0.37, alpha: 1.0)
        )
    }
}
