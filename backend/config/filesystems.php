<?php

declare(strict_types=1);

// The framework default serves the private "local" disk over HTTP (GET/PUT storage/{path}, signed
// URLs). This API stores no files, so those routes are turned off. Other disks keep their defaults.
return [

    'disks' => [

        'local' => [
            'driver' => 'local',
            'root' => storage_path('app/private'),
            'serve' => false,
            'throw' => false,
            'report' => false,
        ],

    ],

];
