<?php

namespace Astacode\JagaIngest;

use Astacode\JagaIngest\Listeners\ReportAuthEvent;
use Illuminate\Auth\Events\Failed;
use Illuminate\Auth\Events\Login;
use Illuminate\Support\Facades\Event;
use Illuminate\Support\ServiceProvider;

class JagaIngestServiceProvider extends ServiceProvider
{
    public function register(): void
    {
        $this->mergeConfigFrom(__DIR__ . '/../config/jaga.php', 'jaga');
    }

    public function boot(): void
    {
        $this->publishes([
            __DIR__ . '/../config/jaga.php' => config_path('jaga.php'),
        ], 'jaga-config');

        Event::listen(Login::class, [ReportAuthEvent::class, 'handle']);
        Event::listen(Failed::class, [ReportAuthEvent::class, 'handle']);
    }
}
