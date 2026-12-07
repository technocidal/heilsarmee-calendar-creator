// swift-tools-version:6.4
import PackageDescription

let package = Package(
    name: "ha-kalender",
    platforms: [
        .macOS(.v27)
    ],
    dependencies: [
        // Vapor 5 (currently beta-tagged on main; stable 4.x tags top out at 4.99.x)
        .package(url: "https://github.com/vapor/vapor.git", exact: "5.0.0-beta.6"),
        .package(url: "https://github.com/valkey-io/valkey-swift.git", from: "1.6.0"),
        .package(url: "https://github.com/scinfu/SwiftSoup.git", from: "2.8.0"),
    ],
    targets: [
        .executableTarget(
            name: "App",
            dependencies: [
                .product(name: "Vapor", package: "vapor"),
                .product(name: "Valkey", package: "valkey-swift"),
                .product(name: "SwiftSoup", package: "SwiftSoup"),
            ],
            swiftSettings: [
                .enableExperimentalFeature("StrictConcurrency"),
            ]
        ),
        .testTarget(
            name: "AppTests",
            dependencies: [
                .target(name: "App"),
            ]
        ),
    ]
)
